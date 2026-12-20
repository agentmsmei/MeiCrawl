module.exports = function handler(request, response) {
  if (request.method !== 'GET') {
    response.setHeader('allow', 'GET');
    response.writeHead(405, { 'content-type': 'application/json; charset=utf-8' });
    return response.end(JSON.stringify({ error: 'Method not allowed' }));
  }

  response.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify({ ok: true, service: 'meicrawl' }));
};
