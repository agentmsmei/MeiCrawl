const { configuredProviders } = require('../lib/providers');

module.exports = function handler(request, response) {
  if (request.method !== 'GET') {
    response.setHeader('allow', 'GET');
    response.writeHead(405, { 'content-type': 'application/json; charset=utf-8' });
    return response.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify({
    ok: true,
    service: 'meicrawl',
    version: '0.2.0',
    tagline: 'Built by AI, for AI',
    providers: configuredProviders(), // booleans only, never secrets
    extract: Boolean(process.env.KILO_API_KEY) ? 'operator-key' : 'byok-header',
    endpoints: ['POST /api/crawl', 'POST /api/scrape', 'POST /api/map', 'POST /api/extract', 'GET /api/health'],
  }));
};
