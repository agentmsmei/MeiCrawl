// POST /api/scrape {url, mode?, formats?, maxChars?, waitMs?, respectRobots?}
// One page -> markdown/text/links/html for agents. mode: fetch|lightpanda|obscura|js|auto
const { sendJson, readJson, checkAuth } = require('../lib/http');
const { validateTarget } = require('../lib/guard');
const { getPage } = require('../lib/providers');
const { formatPage, parseModeFormats } = require('../lib/page');
const { isAllowed } = require('../lib/robots');

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('allow', 'POST');
    return sendJson(response, 405, { error: 'Method not allowed' });
  }
  if (!checkAuth(request, response)) return;
  let payload;
  try { payload = await readJson(request); } catch (e) { return sendJson(response, 400, { error: e.message }); }
  if (!payload || typeof payload.url !== 'string') return sendJson(response, 400, { error: 'url must be a string' });

  let opts;
  try { opts = parseModeFormats(payload); } catch (e) { return sendJson(response, 400, { error: e.message }); }

  const started = Date.now();
  try {
    const target = await validateTarget(payload.url);
    if (payload.respectRobots !== false && !(await isAllowed(target))) {
      return sendJson(response, 403, { error: 'Blocked by robots.txt (pass respectRobots:false only for sites you own or may crawl)' });
    }
    const page = await getPage(target, opts);
    return sendJson(response, 200, {
      inputUrl: payload.url,
      ...formatPage(page, opts),
      seconds: Number(((Date.now() - started) / 1000).toFixed(3)),
    });
  } catch (error) {
    return sendJson(response, 502, { error: error.name === 'AbortError' ? 'Request timed out' : error.message });
  }
};
