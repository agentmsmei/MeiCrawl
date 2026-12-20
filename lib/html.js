// HTML -> text / markdown / links. Regex-based, zero deps: good enough for
// agent context, not a readability engine. Documented as such in README.
const COURSE_PATTERN = /course|programme|program|degree|study|admission|apply|tuition|bachelor|master|phd/i;

function decodeEntities(text) {
  return String(text)
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, v) => String.fromCodePoint(Number(v)))
    .replace(/&#x([0-9a-f]+);/gi, (_, v) => String.fromCodePoint(parseInt(v, 16)));
}

function stripNoise(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
}

function extractTitle(html) {
  const m = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  return m ? decodeEntities(m[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()) : '';
}

function htmlToText(html) {
  return decodeEntities(
    stripNoise(html)
      .replace(/<br\b[^>]*>|<\/(p|div|li|h[1-6]|section|article|tr|td|th|blockquote|pre)\s*>/gi, '\n')
      .replace(/<[^>]*>/g, ' ')
      .replace(/[ \t\r\f\v]+/g, ' ')
      .replace(/\n\s+/g, '\n')
      .replace(/\n{2,}/g, '\n')
      .trim()
  );
}

function htmlToMarkdown(html, baseUrl) {
  let md = stripNoise(html);
  // Prefer <main>/<article> when present and substantial.
  const main = md.match(/<(main|article)\b[^>]*>([\s\S]*?)<\/\1\s*>/i);
  if (main && main[2].replace(/<[^>]*>/g, '').trim().length > 200) md = main[2];

  md = md
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (_, c) => `\n\n\`\`\`\n${decodeEntities(c.replace(/<[^>]*>/g, ''))}\n\`\`\`\n\n`)
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, (_, lvl, c) => `\n\n${'#'.repeat(Number(lvl))} ${c.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()}\n\n`)
    .replace(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi, (_, dq, sq, c) => {
      const label = c.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      let href = decodeEntities(dq ?? sq ?? '').trim();
      try { href = new URL(href, baseUrl).href; } catch { return label; }
      if (!/^https?:/i.test(href) || !label) return label;
      return `[${label}](${href})`;
    })
    .replace(/<img\b[^>]*\balt\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi, (_, dq, sq) => {
      const alt = (dq ?? sq ?? '').trim();
      return alt ? `![${alt}]` : ' ';
    })
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (_, _t, c) => `**${c.replace(/<[^>]*>/g, ' ').trim()}**`)
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (_, _t, c) => `*${c.replace(/<[^>]*>/g, ' ').trim()}*`)
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code\s*>/gi, (_, c) => `\`${c.replace(/<[^>]*>/g, '')}\``)
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<blockquote\b[^>]*>/gi, '\n\n> ')
    .replace(/<br\b[^>]*>/gi, '\n')
    .replace(/<\/(p|div|section|article|ul|ol|table|tr|blockquote)\s*>/gi, '\n\n')
    .replace(/<[^>]*>/g, ' ');

  return decodeEntities(md)
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ +\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractLinks(html, finalUrl) {
  const links = [];
  const seen = new Set();
  const pattern = /<a\b([^>]*?)\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))([^>]*)>/gi;
  let match;
  while ((match = pattern.exec(html))) {
    const href = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '').trim();
    if (!href) continue;
    let resolved;
    try { resolved = new URL(href, finalUrl); } catch { continue; }
    if (!['http:', 'https:'].includes(resolved.protocol)) continue;
    resolved.hash = '';
    if (seen.has(resolved.href)) continue;
    seen.add(resolved.href);
    links.push({
      url: resolved.href,
      sameHost: resolved.hostname.toLowerCase() === finalUrl.hostname.toLowerCase(),
      courseLike: COURSE_PATTERN.test(`${resolved.pathname}${resolved.search}`),
    });
  }
  return links;
}

// Links inside markdown (Lightpanda --dump markdown output).
function linksFromMarkdown(markdown, baseUrl) {
  const links = [];
  const seen = new Set();
  const pattern = /\]\((https?:\/\/[^)\s]+)\)/g;
  let match;
  while ((match = pattern.exec(markdown))) {
    let resolved;
    try { resolved = new URL(match[1], baseUrl); } catch { continue; }
    resolved.hash = '';
    if (seen.has(resolved.href)) continue;
    seen.add(resolved.href);
    links.push({
      url: resolved.href,
      sameHost: resolved.hostname.toLowerCase() === baseUrl.hostname.toLowerCase(),
      courseLike: COURSE_PATTERN.test(`${resolved.pathname}${resolved.search}`),
    });
  }
  return links;
}

// Back-compat page shape used by /api/crawl since v0.1.
function extractPage(html, finalUrl, maxTextChars) {
  const links = extractLinks(html, finalUrl);
  return {
    title: extractTitle(html),
    textPreview: htmlToText(html).slice(0, maxTextChars),
    links,
    sameHostLinks: links.filter((l) => l.sameHost).map((l) => l.url),
    courseLikeLinks: links.filter((l) => l.courseLike).map((l) => l.url),
  };
}

module.exports = { decodeEntities, extractTitle, htmlToText, htmlToMarkdown, extractLinks, linksFromMarkdown, extractPage };
