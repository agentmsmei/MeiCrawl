// POST /api/crawl {urls[1..20], maxTextChars?, mode?, waitMs?, respectRobots?}
// v0.1 response shape kept; mode/provider are additive. respectRobots defaults
// to false here for backward compatibility (new endpoints default true).
const { sendJson, readJson, checkAuth } = require('../lib/http');
const { validateTarget } = require('../lib/guard');
const { getPage, MODES } = require('../lib/providers');
const { extractPage, extractTitle, linksFromMarkdown } = require('../lib/html');
const { isAllowed } = require('../lib/robots');

const MAX_URLS = 20;

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('allow', 'POST');
    return sendJson(response, 405, { error: 'Method not allowed' });
  }
  if (!checkAuth(request, response)) return;
  let payload;
  try { payload = await readJson(request); } catch (e) { return sendJson(response, 400, { error: e.message }); }

  if (!payload || !Array.isArray(payload.urls) || payload.urls.length === 0 || payload.urls.length > MAX_URLS) {
    return sendJson(response, 400, { error: `urls must be an array containing 1 to ${MAX_URLS} URLs` });
  }
  const maxTextChars = payload.maxTextChars === undefined ? 4000 : Number(payload.maxTextChars);
  if (!Number.isInteger(maxTextChars) || maxTextChars < 0 || maxTextChars > 20_000) {
    return sendJson(response, 400, { error: 'maxTextChars must be an integer from 0 to 20000' });
  }
  if (payload.urls.some((u) => typeof u !== 'string')) {
    return sendJson(response, 400, { error: 'Every URL must be a string' });
  }
  const mode = payload.mode === undefined ? 'fetch' : String(payload.mode).toLowerCase();
  if (!MODES.includes(mode)) return sendJson(response, 400, { error: `mode must be one of: ${MODES.join(', ')}` });
  const waitMs = payload.waitMs === undefined ? 0 : Number(payload.waitMs);
  if (!Number.isInteger(waitMs) || waitMs < 0 || waitMs > 30_000) {
    return sendJson(response, 400, { error: 'waitMs must be an integer from 0 to 30000' });
  }

  const results = await Promise.all(payload.urls.map(async (url) => {
    const started = Date.now();
    const seconds = () => Number(((Date.now() - started) / 1000).toFixed(3));
    try {
      const target = await validateTarget(url);
      if (payload.respectRobots === true && !(await isAllowed(target))) {
        return { inputUrl: url, error: 'Blocked by robots.txt', seconds: seconds() };
      }
      const page = await getPage(target, { mode, waitMs });
      let extracted;
      if (page.html !== undefined) {
        extracted = extractPage(page.html, new URL(page.finalUrl), maxTextChars);
      } else {
        const links = linksFromMarkdown(page.markdown || '', new URL(page.finalUrl));
        extracted = {
          title: extractTitle('') || ((page.markdown || '').match(/^#\s+(.+)$/m)?.[1] || ''),
          textPreview: (page.markdown || '').slice(0, maxTextChars),
          links,
          sameHostLinks: links.filter((l) => l.sameHost).map((l) => l.url),
          courseLikeLinks: links.filter((l) => l.courseLike).map((l) => l.url),
        };
      }
      return {
        inputUrl: url,
        provider: page.provider,
        status: page.status,
        finalUrl: page.finalUrl,
        contentType: page.contentType,
        bytes: page.bytes,
        seconds: seconds(),
        ...extracted,
      };
    } catch (error) {
      return {
        inputUrl: url,
        error: error.name === 'AbortError' ? 'Request timed out' : error.message,
        seconds: seconds(),
      };
    }
  }));

  return sendJson(response, 200, { results });
};
