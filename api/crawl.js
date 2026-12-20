const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns').promises;
const net = require('node:net');
const { URL } = require('node:url');

const MAX_URLS = 20;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 10;
const COURSE_PATTERN = /course|programme|program|degree|study|admission|apply|tuition|bachelor|master|phd/i;

function isForbiddenIPv4(address) {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }

  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168)) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isForbiddenIPv6(address) {
  const normalized = address.toLowerCase().split('%')[0];
  if (normalized === '::' || normalized === '::1') return true;

  const mapped = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isForbiddenIPv4(mapped[1]);

  const first = parseInt(normalized.split(':')[0] || '0', 16);
  return (
    (first & 0xfe00) === 0xfc00 || // unique local
    (first & 0xffc0) === 0xfe80 || // link local
    (first & 0xff00) === 0xff00 || // multicast
    (first & 0xffc0) === 0xfec0 // deprecated site local
  );
}

function isForbiddenAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return isForbiddenIPv4(address);
  if (family === 6) return isForbiddenIPv6(address);
  return true;
}

function isForbiddenHostname(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.test') ||
    host.endsWith('.invalid') ||
    host.endsWith('.example')
  );
}

async function validateTarget(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Invalid URL');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http and https URLs are allowed');
  }
  if (url.username || url.password) {
    throw new Error('URL credentials are not allowed');
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (isForbiddenHostname(hostname)) {
    throw new Error('Local or reserved hostnames are not allowed');
  }

  const family = net.isIP(hostname);
  if (family) {
    if (isForbiddenAddress(hostname)) throw new Error('Private or reserved IP addresses are not allowed');
  } else {
    let records;
    try {
      records = await dns.lookup(hostname, { all: true, verbatim: true });
    } catch {
      throw new Error('Hostname could not be resolved');
    }
    if (!records.length || records.some((record) => isForbiddenAddress(record.address))) {
      throw new Error('Hostname resolves to a private or reserved IP address');
    }
  }

  return url;
}

function requestOnce(url, signal) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.get(
      url,
      {
        signal,
        headers: {
          'user-agent': 'MeiCrawl/1.0',
          accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
        },
      },
      (response) => {
        const chunks = [];
        let bytes = 0;
        let tooLarge = false;

        response.on('data', (chunk) => {
          if (tooLarge) return;
          const remaining = MAX_BODY_BYTES - bytes;
          if (chunk.length > remaining) {
            chunks.push(chunk.subarray(0, Math.max(0, remaining)));
            bytes = MAX_BODY_BYTES;
            tooLarge = true;
            response.destroy();
            return;
          }
          chunks.push(chunk);
          bytes += chunk.length;
        });

        response.on('end', () => {
          resolve({
            status: response.statusCode || 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
            bytes,
          });
        });

        response.on('close', () => {
          if (response.complete) return;
          resolve({
            status: response.statusCode || 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
            bytes,
          });
        });

        response.on('error', reject);
      }
    );

    request.on('error', reject);
  });
}

async function fetchPage(initialUrl) {
  let currentUrl = initialUrl;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  timeout.unref?.();

  try {
    for (let redirects = 0; ; redirects += 1) {
      const validated = await validateTarget(currentUrl.href);
      const result = await requestOnce(validated, controller.signal);
      const location = result.headers.location;
      if (![301, 302, 303, 307, 308].includes(result.status) || !location) {
        return { ...result, finalUrl: validated.href };
      }
      if (redirects >= MAX_REDIRECTS) throw new Error('Too many redirects');
      currentUrl = new URL(location, validated);
    }
  } finally {
    clearTimeout(timeout);
  }
}

function decodeEntities(text) {
  return text
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, value) => String.fromCodePoint(Number(value)))
    .replace(/&#x([0-9a-f]+);/gi, (_, value) => String.fromCodePoint(parseInt(value, 16)));
}

function extractPage(html, finalUrl, maxTextChars) {
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()) : '';

  const text = decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<br\b[^>]*>|<\/(p|div|li|h[1-6]|section|article|tr|td|th)\s*>/gi, '\n')
      .replace(/<[^>]*>/g, ' ')
      .replace(/[ \t\r\f\v]+/g, ' ')
      .replace(/\n\s+/g, '\n')
      .replace(/\n{2,}/g, '\n')
      .trim()
  );

  const links = [];
  const seen = new Set();
  const linkPattern = /<a\b([^>]*?)\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))([^>]*)>/gi;
  let match;

  while ((match = linkPattern.exec(html))) {
    const href = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '').trim();
    if (!href) continue;

    let resolved;
    try {
      resolved = new URL(href, finalUrl);
    } catch {
      continue;
    }
    if (!['http:', 'https:'].includes(resolved.protocol)) continue;

    const normalized = resolved.href;
    if (seen.has(normalized)) continue;
    seen.add(normalized);

    links.push({
      url: normalized,
      sameHost: resolved.hostname.toLowerCase() === finalUrl.hostname.toLowerCase(),
      courseLike: COURSE_PATTERN.test(`${resolved.pathname}${resolved.search}${resolved.hash}`),
    });
  }

  return {
    title,
    textPreview: text.slice(0, maxTextChars),
    links,
    sameHostLinks: links.filter((link) => link.sameHost).map((link) => link.url),
    courseLikeLinks: links.filter((link) => link.courseLike).map((link) => link.url),
  };
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > 64 * 1024) throw new Error('Request body exceeds 64 KB');
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('Request body must be valid JSON');
  }
}

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('allow', 'POST');
    return sendJson(response, 405, { error: 'Method not allowed' });
  }

  const expectedKey = process.env.MEICRAWL_API_KEY;
  if (expectedKey && request.headers['x-api-key'] !== expectedKey) {
    return sendJson(response, 401, { error: 'Unauthorized' });
  }

  let payload;
  try {
    payload = await readJson(request);
  } catch (error) {
    return sendJson(response, 400, { error: error.message });
  }

  if (!payload || !Array.isArray(payload.urls) || payload.urls.length === 0 || payload.urls.length > MAX_URLS) {
    return sendJson(response, 400, { error: `urls must be an array containing 1 to ${MAX_URLS} URLs` });
  }

  const maxTextChars = payload.maxTextChars === undefined ? 4000 : Number(payload.maxTextChars);
  if (!Number.isInteger(maxTextChars) || maxTextChars < 0 || maxTextChars > 20_000) {
    return sendJson(response, 400, { error: 'maxTextChars must be an integer from 0 to 20000' });
  }
  if (payload.urls.some((url) => typeof url !== 'string')) {
    return sendJson(response, 400, { error: 'Every URL must be a string' });
  }

  const results = await Promise.all(
    payload.urls.map(async (url) => {
      const started = Date.now();
      try {
        const target = await validateTarget(url);
        const fetched = await fetchPage(target);
        const contentType = String(fetched.headers['content-type'] || '');
        const extracted = extractPage(fetched.body, new URL(fetched.finalUrl), maxTextChars);
        return {
          inputUrl: url,
          status: fetched.status,
          finalUrl: fetched.finalUrl,
          contentType,
          bytes: fetched.bytes,
          seconds: Number(((Date.now() - started) / 1000).toFixed(3)),
          ...extracted,
        };
      } catch (error) {
        return {
          inputUrl: url,
          error: error.name === 'AbortError' ? 'Request timed out' : error.message,
          seconds: Number(((Date.now() - started) / 1000).toFixed(3)),
        };
      }
    })
  );

  return sendJson(response, 200, { results });
};
