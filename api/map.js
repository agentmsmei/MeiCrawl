// POST /api/map {url, limit?} -> discovered URLs: robots sitemaps + /sitemap.xml
// (one sitemap-index level) + same-host homepage links. No deep crawling.
const { sendJson, readJson, checkAuth, fetchPage } = require('../lib/http');
const { validateTarget } = require('../lib/guard');
const { extractLinks, decodeEntities } = require('../lib/html');
const { getRobots, isAllowed } = require('../lib/robots');

function sitemapLocs(xml) {
  const locs = [];
  const pattern = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
  let m;
  while ((m = pattern.exec(xml))) locs.push(decodeEntities(m[1]));
  return locs;
}

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('allow', 'POST');
    return sendJson(response, 405, { error: 'Method not allowed' });
  }
  if (!checkAuth(request, response)) return;
  let payload;
  try { payload = await readJson(request); } catch (e) { return sendJson(response, 400, { error: e.message }); }
  if (!payload || typeof payload.url !== 'string') return sendJson(response, 400, { error: 'url must be a string' });
  const limit = payload.limit === undefined ? 200 : Number(payload.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    return sendJson(response, 400, { error: 'limit must be an integer from 1 to 1000' });
  }

  try {
    const target = await validateTarget(payload.url);
    if (payload.respectRobots !== false && !(await isAllowed(target))) {
      return sendJson(response, 403, { error: 'Blocked by robots.txt' });
    }
    const found = new Map(); // url -> source
    const add = (u, source) => {
      try {
        const parsed = new URL(u, target);
        if (!['http:', 'https:'].includes(parsed.protocol)) return;
        parsed.hash = '';
        if (!found.has(parsed.href)) found.set(parsed.href, source);
      } catch { /* skip */ }
    };

    const robots = await getRobots(target.origin);
    const sitemapUrls = [...new Set([...robots.sitemaps, new URL('/sitemap.xml', target.origin).href])].slice(0, 5);
    for (const sitemapUrl of sitemapUrls) {
      try {
        const res = await fetchPage(await validateTarget(sitemapUrl), { timeoutMs: 10_000 });
        if (res.status < 200 || res.status >= 300) continue;
        const locs = sitemapLocs(res.body);
        const isIndex = /<sitemapindex/i.test(res.body);
        if (isIndex) {
          for (const child of locs.slice(0, 5)) {
            try {
              const childRes = await fetchPage(await validateTarget(child), { timeoutMs: 10_000 });
              if (childRes.status >= 200 && childRes.status < 300) {
                for (const loc of sitemapLocs(childRes.body)) add(loc, 'sitemap');
              }
            } catch { /* skip child */ }
            if (found.size >= limit) break;
          }
        } else {
          for (const loc of locs) add(loc, 'sitemap');
        }
      } catch { /* skip sitemap */ }
      if (found.size >= limit) break;
    }

    if (found.size < limit) {
      try {
        const home = await fetchPage(target);
        for (const link of extractLinks(home.body, new URL(home.finalUrl))) {
          if (link.sameHost) add(link.url, 'homepage');
        }
      } catch { /* homepage optional */ }
    }

    const urls = [...found.entries()].slice(0, limit).map(([url, source]) => ({ url, source }));
    return sendJson(response, 200, { inputUrl: payload.url, count: urls.length, urls });
  } catch (error) {
    return sendJson(response, 502, { error: error.message });
  }
};
