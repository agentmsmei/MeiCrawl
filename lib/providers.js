// Provider interface: one getPage(url, {mode}) for every renderer.
//
//   mode "fetch"      plain HTTP, works everywhere incl. Vercel serverless (default)
//   mode "lightpanda" JS rendering via Lightpanda (AGPL — bring your own binary/service, never bundled)
//   mode "obscura"    JS rendering via Obscura (Apache-2.0)
//   mode "js"         first configured JS provider (lightpanda, then obscura)
//   mode "auto"       fetch first; if the page looks like an empty JS shell and a
//                     JS provider is configured, re-render with it
//
// A JS provider is configured by the OPERATOR (env only, never request input —
// accepting endpoints from callers would be an SSRF hole), one of:
//   LIGHTPANDA_BIN=/path/to/lightpanda     local/Docker binary
//   OBSCURA_BIN=/path/to/obscura           local/Docker binary
//   LIGHTPANDA_ENDPOINT=ws://host:9222/... CDP WebSocket (lightpanda serve / obscura serve)
//   OBSCURA_ENDPOINT=ws://host:9222/...    CDP WebSocket
//   LIGHTPANDA_ENDPOINT=https://sidecar/   HTTP adapter: POST {url, waitMs} ->
//   OBSCURA_ENDPOINT=https://sidecar/      JSON {html|markdown|text, finalUrl, status} or raw HTML
//   MEICRAWL_BROWSER_ENDPOINT=...          generic fallback for either
//   MEICRAWL_BROWSER_TOKEN=...             optional bearer token for HTTP adapters
//
// Honest limit: binaries cannot run inside a plain Vercel function. On Vercel,
// run Lightpanda/Obscura somewhere else (VPS, container, sandbox) and point the
// endpoint env at it; locally/Docker the binary mode just works.
const { execFile } = require('node:child_process');
const { fetchPage } = require('./http');
const { validateTarget } = require('./guard');

const MODES = ['fetch', 'lightpanda', 'obscura', 'js', 'auto'];

function providerConfig(name) {
  const upper = name.toUpperCase();
  return {
    bin: process.env[`${upper}_BIN`] || '',
    endpoint: process.env[`${upper}_ENDPOINT`] || process.env.MEICRAWL_BROWSER_ENDPOINT || '',
  };
}

function isConfigured(name) {
  const c = providerConfig(name);
  return Boolean(c.bin || c.endpoint);
}

function configuredProviders() {
  return {
    fetch: true,
    lightpanda: isConfigured('lightpanda'),
    obscura: isConfigured('obscura'),
  };
}

async function fetchProvider(url) {
  const res = await fetchPage(url);
  return {
    provider: 'fetch',
    status: res.status,
    finalUrl: res.finalUrl,
    contentType: String(res.headers['content-type'] || ''),
    bytes: res.bytes,
    truncated: Boolean(res.truncated),
    html: res.body,
  };
}

function runBinary(bin, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && !stdout) {
        reject(new Error(`${bin} failed: ${String(stderr || error.message).slice(-300)}`));
        return;
      }
      resolve(String(stdout || ''));
    });
  });
}

async function binaryProvider(name, bin, url, waitMs) {
  const timeoutMs = Math.max(waitMs, 15_000) + 15_000;
  if (name === 'lightpanda') {
    // Lightpanda dumps markdown directly (text + inline links).
    const markdown = await runBinary(bin, ['fetch', '--dump', 'markdown', url.href], timeoutMs);
    if (!markdown.trim()) throw new Error('Lightpanda returned empty output');
    return { provider: 'lightpanda', status: 200, finalUrl: url.href, contentType: 'text/markdown', bytes: Buffer.byteLength(markdown), markdown };
  }
  const html = await runBinary(
    bin,
    ['fetch', url.href, '--dump', 'html', '--wait-until', 'networkidle0', '--timeout', String(Math.ceil(timeoutMs / 1000))],
    timeoutMs
  );
  if (!html.trim()) throw new Error('Obscura returned empty output');
  return { provider: 'obscura', status: 200, finalUrl: url.href, contentType: 'text/html', bytes: Buffer.byteLength(html), html };
}

async function httpAdapterProvider(name, endpoint, url, waitMs) {
  const headers = { 'content-type': 'application/json' };
  if (process.env.MEICRAWL_BROWSER_TOKEN) headers.authorization = `Bearer ${process.env.MEICRAWL_BROWSER_TOKEN}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ url: url.href, provider: name, waitMs }),
    signal: AbortSignal.timeout(Math.max(waitMs, 15_000) + 15_000),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`${name} endpoint returned HTTP ${res.status}`);
  let data = null;
  try { data = JSON.parse(body); } catch { /* raw HTML below */ }
  if (data && (data.html || data.markdown || data.text)) {
    return {
      provider: name,
      status: data.status || 200,
      finalUrl: data.finalUrl || url.href,
      contentType: data.html ? 'text/html' : 'text/markdown',
      bytes: Buffer.byteLength(data.html || data.markdown || data.text),
      html: data.html || undefined,
      markdown: data.markdown || data.text || undefined,
    };
  }
  if (!body.trim()) throw new Error(`${name} endpoint returned empty output`);
  return { provider: name, status: 200, finalUrl: url.href, contentType: 'text/html', bytes: Buffer.byteLength(body), html: body };
}

// Minimal CDP client over the global WebSocket (Node >= 22). Works with
// `lightpanda serve` and Obscura's CDP server; no puppeteer dependency.
async function cdpProvider(name, endpoint, url, waitMs) {
  if (typeof WebSocket === 'undefined') {
    throw new Error('CDP endpoint mode needs Node >= 22 (global WebSocket); use the HTTP adapter or binary mode');
  }
  const timeoutMs = Math.max(waitMs, 10_000) + 15_000;
  const ws = new WebSocket(endpoint);
  let seq = 0;
  const pending = new Map();
  const listeners = new Map();
  const fail = (err) => { for (const p of pending.values()) p.reject(err); pending.clear(); };

  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${name} CDP connect timed out`)), 10_000);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(t); reject(new Error(`${name} CDP connect failed`)); }, { once: true });
  });
  ws.addEventListener('message', (event) => {
    let msg;
    try { msg = JSON.parse(String(event.data)); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`CDP error: ${msg.error.message || 'unknown'}`));
      else p.resolve(msg.result || {});
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params || {}, msg.sessionId);
    }
  });
  ws.addEventListener('close', () => fail(new Error(`${name} CDP connection closed`)));

  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq;
    const t = setTimeout(() => { pending.delete(id); reject(new Error(`CDP ${method} timed out`)); }, timeoutMs);
    pending.set(id, {
      resolve: (v) => { clearTimeout(t); resolve(v); },
      reject: (e) => { clearTimeout(t); reject(e); },
    });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const once = (method, sessionId) => new Promise((resolve) => {
    const fn = (params, sid) => { if (!sessionId || sid === sessionId) resolve(params); };
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  });

  try {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    const loaded = once('Page.loadEventFired', sessionId);
    await send('Page.navigate', { url: url.href }, sessionId);
    await Promise.race([loaded, new Promise((r) => setTimeout(r, Math.max(waitMs, 5_000)))]);
    if (waitMs > 0) await new Promise((r) => setTimeout(r, Math.min(waitMs, 5_000)));
    const evalResult = await send('Runtime.evaluate', {
      expression: 'JSON.stringify({html: document.documentElement.outerHTML, finalUrl: location.href, title: document.title})',
      returnByValue: true,
    }, sessionId);
    const value = evalResult?.result?.value;
    if (!value) throw new Error(`${name} CDP returned no page content`);
    const page = JSON.parse(value);
    await send('Target.closeTarget', { targetId }).catch(() => {});
    return {
      provider: name,
      status: 200,
      finalUrl: page.finalUrl || url.href,
      contentType: 'text/html',
      bytes: Buffer.byteLength(page.html || ''),
      html: page.html || '',
    };
  } finally {
    try { ws.close(); } catch { /* already closed */ }
  }
}

async function jsProvider(name, url, waitMs) {
  const { bin, endpoint } = providerConfig(name);
  if (bin) return binaryProvider(name, bin, url, waitMs);
  if (endpoint.startsWith('ws://') || endpoint.startsWith('wss://')) return cdpProvider(name, endpoint, url, waitMs);
  if (endpoint.startsWith('http://') || endpoint.startsWith('https://')) return httpAdapterProvider(name, endpoint, url, waitMs);
  throw new Error(
    `${name} is not configured. Set ${name.toUpperCase()}_BIN (local/Docker binary) or ` +
    `${name.toUpperCase()}_ENDPOINT (CDP ws:// or HTTP adapter). Binaries cannot run inside a plain Vercel function.`
  );
}

function looksLikeJsShell(page) {
  if (!page.html) return false;
  const text = page.html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length < 200;
}

// url: validated URL object. Returns {provider,status,finalUrl,contentType,bytes,html?|markdown?}
async function getPage(url, { mode = 'fetch', waitMs = 0 } = {}) {
  if (!MODES.includes(mode)) throw new Error(`mode must be one of: ${MODES.join(', ')}`);
  if ((mode === 'lightpanda' || mode === 'obscura') && !isConfigured(mode)) {
    throw new Error(`${mode} is not configured. Set ${mode.toUpperCase()}_BIN (local/Docker binary) or ${mode.toUpperCase()}_ENDPOINT (CDP ws:// or HTTP adapter). Binaries cannot run inside a plain Vercel function.`);
  }
  if (mode === 'js' && !isConfigured('lightpanda') && !isConfigured('obscura')) {
    throw new Error('No JS provider configured. Set LIGHTPANDA_BIN/ENDPOINT or OBSCURA_BIN/ENDPOINT (see README).');
  }
  await validateTarget(url.href); // re-check even for browser providers
  if (mode === 'fetch') return fetchProvider(url);
  if (mode === 'lightpanda' || mode === 'obscura') return jsProvider(mode, url, waitMs);
  if (mode === 'js') {
    if (isConfigured('lightpanda')) return jsProvider('lightpanda', url, waitMs);
    if (isConfigured('obscura')) return jsProvider('obscura', url, waitMs);
    throw new Error('No JS provider configured. Set LIGHTPANDA_BIN/ENDPOINT or OBSCURA_BIN/ENDPOINT (see README).');
  }
  // auto
  const page = await fetchProvider(url);
  if (looksLikeJsShell(page) && (isConfigured('lightpanda') || isConfigured('obscura'))) {
    try {
      const rendered = await getPage(url, { mode: 'js', waitMs });
      return { ...rendered, provider: `${rendered.provider} (auto)` };
    } catch { return page; } // honest fallback: return what fetch got
  }
  return page;
}

module.exports = { getPage, configuredProviders, MODES };
