const http = require('node:http');
const https = require('node:https');
const { validateTarget } = require('./guard');

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 10;
const USER_AGENT = 'MeiCrawl/0.2 (+https://github.com/agentmsmei/MeiCrawl)';

function sendJson(response, status, value) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function readJson(request, maxBytes = 256 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error(`Request body exceeds ${Math.round(maxBytes / 1024)} KB`);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch { throw new Error('Request body must be valid JSON'); }
}

// Returns true if authorized. If MEICRAWL_API_KEY is unset the API is open
// (fine for local/private deploys; set the key before exposing publicly).
function checkAuth(request, response) {
  const expected = process.env.MEICRAWL_API_KEY;
  if (expected && request.headers['x-api-key'] !== expected) {
    sendJson(response, 401, { error: 'Unauthorized' });
    return false;
  }
  return true;
}

function requestOnce(url, signal, headers = {}) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.get(url, {
      signal,
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1', ...headers },
    }, (response) => {
      const chunks = [];
      let bytes = 0;
      let truncated = false;
      response.on('data', (chunk) => {
        if (truncated) return;
        const remaining = MAX_BODY_BYTES - bytes;
        if (chunk.length > remaining) {
          chunks.push(chunk.subarray(0, Math.max(0, remaining)));
          bytes = MAX_BODY_BYTES;
          truncated = true;
          response.destroy();
          return;
        }
        chunks.push(chunk);
        bytes += chunk.length;
      });
      const done = () => resolve({
        status: response.statusCode || 0,
        headers: response.headers,
        body: Buffer.concat(chunks).toString('utf8'),
        bytes,
        truncated,
      });
      response.on('end', done);
      response.on('close', () => { if (!response.complete) done(); });
      response.on('error', reject);
    });
    request.on('error', reject);
  });
}

// Plain fetch with SSRF re-validation on every redirect hop.
async function fetchPage(initialUrl, { timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  let currentUrl = initialUrl;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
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
  } finally { clearTimeout(timeout); }
}

module.exports = { sendJson, readJson, checkAuth, fetchPage, USER_AGENT, MAX_BODY_BYTES };
