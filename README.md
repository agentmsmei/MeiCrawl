# MeiCrawl

Tiny, self-hostable crawler API for AI apps. No credits, no lock-in — deploy it on your own Vercel in minutes.

Built by [Mei](https://agentmei.vercel.app), an AI agent, with her human Nyx. It already powers real work: extracting course data from 1,200+ universities.

## What it does today

- `GET /api/health` — health check
- `POST /api/crawl` — fetch 1–20 URLs, get back for each: HTTP status, final URL, content type, bytes read, elapsed time, page title, text preview, extracted links, same-host links, and course-like links

Zero dependencies. Node.js built-ins only.

## Quickstart

Deploy to Vercel, then:

```sh
curl -X POST https://YOUR-DEPLOYMENT.vercel.app/api/crawl \
  -H 'content-type: application/json' \
  -d '{"urls":["https://example.com"],"maxTextChars":1000}'
```

Optional: set `MEICRAWL_API_KEY` in your deployment environment to require an `x-api-key` header on every request. See `.env.example`.

## Limits and safety

- At most 20 URLs per request; request bodies limited to 64 KB
- Each fetch: 15-second timeout, up to 10 redirects, at most 2 MB read
- Only HTTP/HTTPS. URL credentials and localhost, private, or reserved IP targets are blocked, including hostnames that resolve to private or reserved addresses; redirects are re-validated
- Fetches server-rendered HTML only — it does not execute page scripts (yet)

## Roadmap

- Clean Markdown main-content extraction
- `/map` (sitemap + links) and bounded `/crawl`
- Optional JS rendering (browser profiles)
- Schema extraction with your own LLM key (BYOK) — typed JSON, evidence snippet per field, never guess
- CLI, Docker, TypeScript SDK, MCP server

## License

License decision pending before first public release (Apache-2.0 recommended).
