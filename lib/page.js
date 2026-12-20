// Shared: turn a provider page into agent-friendly formats.
const { extractTitle, htmlToText, htmlToMarkdown, extractLinks, linksFromMarkdown } = require('./html');

function formatPage(page, { formats = ['markdown'], maxChars = 20_000 } = {}) {
  const finalUrl = new URL(page.finalUrl);
  const out = {
    provider: page.provider,
    status: page.status,
    finalUrl: page.finalUrl,
    contentType: page.contentType,
    bytes: page.bytes,
  };
  if (page.truncated) out.truncated = true;
  const markdown = page.markdown || (page.html ? htmlToMarkdown(page.html, finalUrl) : '');
  const text = page.html ? htmlToText(page.html) : markdown;
  out.title = page.html ? extractTitle(page.html) : (markdown.match(/^#\s+(.+)$/m)?.[1] || '');
  if (formats.includes('markdown')) out.markdown = markdown.slice(0, maxChars);
  if (formats.includes('text')) out.text = text.slice(0, maxChars);
  if (formats.includes('html') && page.html) out.html = page.html.slice(0, maxChars);
  if (formats.includes('links')) {
    out.links = page.html ? extractLinks(page.html, finalUrl) : linksFromMarkdown(markdown, finalUrl);
  }
  return out;
}

function parseModeFormats(payload) {
  const mode = payload.mode === undefined ? 'fetch' : String(payload.mode).toLowerCase();
  const formats = payload.formats === undefined ? ['markdown'] : payload.formats;
  if (!Array.isArray(formats) || formats.some((f) => !['markdown', 'text', 'html', 'links'].includes(f))) {
    throw new Error('formats must be an array containing markdown, text, html and/or links');
  }
  const maxChars = payload.maxChars === undefined ? 20_000 : Number(payload.maxChars);
  if (!Number.isInteger(maxChars) || maxChars < 0 || maxChars > 200_000) {
    throw new Error('maxChars must be an integer from 0 to 200000');
  }
  const waitMs = payload.waitMs === undefined ? 0 : Number(payload.waitMs);
  if (!Number.isInteger(waitMs) || waitMs < 0 || waitMs > 30_000) {
    throw new Error('waitMs must be an integer from 0 to 30000');
  }
  return { mode, formats, maxChars, waitMs };
}

module.exports = { formatPage, parseModeFormats };
