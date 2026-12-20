const test = require('node:test');
const assert = require('node:assert');
const { htmlToMarkdown, htmlToText, extractLinks } = require('../lib/html');
const { parseRobots } = require('../lib/robots');
const { validateTarget } = require('../lib/guard');
const { parseJsonLoose } = require('../lib/llm');
const { getPage, configuredProviders } = require('../lib/providers');

const HTML = `<html><head><title>Test Page</title><script>alert(1)</script></head>
<body><main><h1>Hello</h1><p>Study <strong>Computer Science</strong> in
<a href="/courses/cs">our CS course</a>.</p><ul><li>IELTS 6.5</li><li>Tuition free</li></ul></main></body></html>`;

test('markdown conversion', () => {
  const md = htmlToMarkdown(HTML, new URL('https://example.edu/'));
  assert.match(md, /# Hello/);
  assert.match(md, /\*\*Computer Science\*\*/);
  assert.match(md, /\[our CS course\]\(https:\/\/example\.edu\/courses\/cs\)/);
  assert.match(md, /- IELTS 6\.5/);
  assert.doesNotMatch(md, /alert/);
});

test('text + links', () => {
  assert.match(htmlToText(HTML), /Hello/);
  const links = extractLinks(HTML, new URL('https://example.edu/'));
  assert.equal(links.length, 1);
  assert.equal(links[0].sameHost, true);
  assert.equal(links[0].courseLike, true);
});

test('robots parsing', () => {
  const rules = parseRobots('User-agent: *\nDisallow: /private/\nSitemap: https://x.edu/sitemap.xml\n');
  assert.deepEqual(rules.disallow, ['/private/']);
  assert.deepEqual(rules.sitemaps, ['https://x.edu/sitemap.xml']);
  const mine = parseRobots('User-agent: *\nDisallow: /a/\n\nUser-agent: meicrawl\nDisallow: /b/\n');
  assert.deepEqual(mine.disallow, ['/b/']);
});

test('SSRF guard rejects private/local', async () => {
  await assert.rejects(() => validateTarget('http://localhost/admin'));
  await assert.rejects(() => validateTarget('http://127.0.0.1/'));
  await assert.rejects(() => validateTarget('http://169.254.169.254/latest/meta-data/'));
  await assert.rejects(() => validateTarget('https://user:pass@example.com/'));
  await assert.rejects(() => validateTarget('file:///etc/passwd'));
});

test('loose JSON parsing for model output', () => {
  assert.deepEqual(parseJsonLoose('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonLoose('Here: {"b":2} done'), { b: 2 });
  assert.throws(() => parseJsonLoose('no json'));
});

test('unconfigured JS provider fails honestly', async () => {
  delete process.env.LIGHTPANDA_BIN;
  delete process.env.LIGHTPANDA_ENDPOINT;
  delete process.env.MEICRAWL_BROWSER_ENDPOINT;
  assert.equal(configuredProviders().fetch, true);
  await assert.rejects(
    () => getPage(new URL('https://example.com/'), { mode: 'lightpanda' }),
    /not configured/
  );
  await assert.rejects(() => getPage(new URL('https://example.com/'), { mode: 'bogus' }), /mode must be/);
});
