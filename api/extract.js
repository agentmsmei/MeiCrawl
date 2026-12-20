// POST /api/extract {url|content, schema, prompt?, mode?, model?}
// AI extraction with Kilo (OpenAI-compatible), BYOK: caller header
// x-llm-api-key, or operator env KILO_API_KEY. Keys are never logged/stored.
// Guard: without MEICRAWL_API_KEY set, caller must bring their own LLM key,
// so a public deploy cannot be abused as a free LLM proxy.
const { sendJson, readJson, checkAuth } = require('../lib/http');
const { validateTarget } = require('../lib/guard');
const { getPage } = require('../lib/providers');
const { formatPage, parseModeFormats } = require('../lib/page');
const { isAllowed } = require('../lib/robots');
const { extractWithKilo } = require('../lib/llm');

module.exports = async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('allow', 'POST');
    return sendJson(response, 405, { error: 'Method not allowed' });
  }
  if (!checkAuth(request, response)) return;
  let payload;
  try { payload = await readJson(request, 512 * 1024); } catch (e) { return sendJson(response, 400, { error: e.message }); }
  if (!payload || typeof payload.schema !== 'object' || payload.schema === null) {
    return sendJson(response, 400, { error: 'schema must be a JSON Schema object or {field: description} map' });
  }
  const callerKey = request.headers['x-llm-api-key'] || '';
  if (!callerKey && !process.env.KILO_API_KEY && !process.env.MEICRAWL_API_KEY) {
    return sendJson(response, 401, {
      error: 'Bring your own Kilo key: send header x-llm-api-key, or operator sets KILO_API_KEY / MEICRAWL_API_KEY',
    });
  }

  const started = Date.now();
  try {
    let content = typeof payload.content === 'string' ? payload.content : '';
    let source = 'provided-content';
    if (!content) {
      if (typeof payload.url !== 'string') return sendJson(response, 400, { error: 'Provide url or content' });
      const opts = parseModeFormats({ ...payload, formats: ['markdown'] });
      const target = await validateTarget(payload.url);
      if (payload.respectRobots !== false && !(await isAllowed(target))) {
        return sendJson(response, 403, { error: 'Blocked by robots.txt' });
      }
      const page = await getPage(target, opts);
      content = formatPage(page, { formats: ['markdown'], maxChars: 30_000 }).markdown;
      source = page.finalUrl;
      if (!content.trim()) return sendJson(response, 502, { error: 'Page returned no extractable content' });
    }
    const result = await extractWithKilo({
      content,
      schema: payload.schema,
      prompt: typeof payload.prompt === 'string' ? payload.prompt.slice(0, 1000) : '',
      model: typeof payload.model === 'string' ? payload.model : '',
      apiKey: callerKey,
    });
    return sendJson(response, 200, {
      data: result.data,
      source,
      model: result.model,
      usage: result.usage,
      seconds: Number(((Date.now() - started) / 1000).toFixed(3)),
    });
  } catch (error) {
    return sendJson(response, 502, { error: error.message });
  }
};
