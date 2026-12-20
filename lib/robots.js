// Minimal robots.txt respect: groups for "meicrawl" or "*", Disallow prefixes.
// Fail-open when robots.txt is unreachable (standard crawler behaviour).
const { fetchPage } = require('./http');

const cache = new Map(); // host -> { rules, expires }

function parseRobots(text, agent = 'meicrawl') {
  const groups = [];
  let current = null;
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === 'user-agent') {
      if (!current || current.rules.length) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
    } else if (field === 'disallow' && current && value) {
      current.rules.push(value);
    } else if (field === 'sitemap') {
      groups.sitemaps = groups.sitemaps || [];
      groups.sitemaps.push(value);
    }
  }
  const mine = groups.filter((g) => g.agents.includes(agent));
  const star = groups.filter((g) => g.agents.includes('*'));
  const chosen = mine.length ? mine : star;
  return { disallow: chosen.flatMap((g) => g.rules), sitemaps: groups.sitemaps || [] };
}

async function getRobots(origin) {
  const host = new URL(origin).host;
  const hit = cache.get(host);
  if (hit && hit.expires > Date.now()) return hit.rules;
  let rules = { disallow: [], sitemaps: [] };
  try {
    const res = await fetchPage(new URL('/robots.txt', origin), { timeoutMs: 5_000 });
    if (res.status >= 200 && res.status < 300) rules = parseRobots(res.body);
  } catch { /* fail open */ }
  cache.set(host, { rules, expires: Date.now() + 10 * 60 * 1000 });
  return rules;
}

async function isAllowed(url) {
  const rules = await getRobots(url.origin);
  const path = url.pathname + url.search;
  return !rules.disallow.some((prefix) => prefix !== '/' ? path.startsWith(prefix) : true);
}

module.exports = { parseRobots, getRobots, isAllowed };
