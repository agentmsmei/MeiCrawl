// Local / Docker mode: same handlers, plain Node http server. This is where
// LIGHTPANDA_BIN / OBSCURA_BIN binaries can actually run.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const routes = {
  '/api/health': require('./api/health'),
  '/api/crawl': require('./api/crawl'),
  '/api/scrape': require('./api/scrape'),
  '/api/map': require('./api/map'),
  '/api/extract': require('./api/extract'),
};

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const handler = routes[url.pathname];
  if (handler) {
    try { await handler(request, response); }
    catch { if (!response.headersSent) { response.writeHead(500); response.end('{"error":"Internal error"}'); } }
    return;
  }
  if (url.pathname === '/' || url.pathname === '/index.html') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return response.end(fs.readFileSync(path.join(__dirname, 'index.html')));
  }
  response.writeHead(404, { 'content-type': 'application/json' });
  response.end('{"error":"Not found"}');
});

const port = Number(process.env.PORT || 3000);
server.listen(port, () => console.log(`MeiCrawl listening on http://localhost:${port}`));
