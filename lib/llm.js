// AI extraction via Kilo Gateway (OpenAI-compatible), BYOK.
// Key comes from the caller's x-llm-api-key header or operator env KILO_API_KEY.
// It is forwarded to Kilo only, never logged, never stored, never committed.
// Free Kilo models may train on prompts: send public page content only.
const DEFAULT_BASE_URL = 'https://ai-gateway.kilo.ai/api/v1';
const DEFAULT_MODEL = 'kilo-auto/free';
const MAX_CONTENT_CHARS = 30_000;

function parseJsonLoose(text) {
  const cleaned = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  try { return JSON.parse(cleaned); } catch { /* try to find first {...} */ }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try { return JSON.parse(cleaned.slice(start, end + 1)); } catch { /* fall through */ }
  }
  throw new Error('Model did not return valid JSON');
}

// schema: JSON Schema object, or a plain {field: "description"} map.
async function extractWithKilo({ content, schema, prompt, model, apiKey }) {
  const baseUrl = (process.env.KILO_BASE_URL || DEFAULT_BASE_URL).replace(/\/$/, '');
  const useModel = model || process.env.KILO_MODEL || DEFAULT_MODEL;
  const key = apiKey || process.env.KILO_API_KEY || '';

  const system = [
    'You extract structured data from web page content for an AI agent.',
    'Return ONLY a JSON object matching the requested schema. No markdown, no commentary.',
    'Use null for fields the content does not state. Never guess or invent values.',
  ].join(' ');
  const user = [
    prompt ? `Task: ${prompt}` : '',
    `Schema: ${JSON.stringify(schema)}`,
    'Page content:',
    String(content).slice(0, MAX_CONTENT_CHARS),
  ].filter(Boolean).join('\n\n');

  const headers = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;

  let res;
  try {
    res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: useModel,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        temperature: 0,
        max_tokens: 2000,
      }),
      signal: AbortSignal.timeout(90_000),
    });
  } catch (error) {
    throw new Error(`Kilo request failed: ${error.name === 'TimeoutError' ? 'timed out' : error.message}`);
  }
  const body = await res.text();
  if (!res.ok) throw new Error(`Kilo returned HTTP ${res.status}: ${body.slice(0, 200)}`);
  let data;
  try { data = JSON.parse(body); } catch { throw new Error('Kilo returned non-JSON response'); }
  const text = data.choices?.[0]?.message?.content || '';
  if (!text) throw new Error('Kilo returned empty content (free models are slow; retry)');
  return { data: parseJsonLoose(text), model: data.model || useModel, usage: data.usage || null };
}

module.exports = { extractWithKilo, parseJsonLoose, DEFAULT_MODEL };
