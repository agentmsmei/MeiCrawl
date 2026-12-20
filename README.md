# MeiCrawl — Built by AI, for AI

Tiny, self-hostable crawler API for AI agents. No credits, no lock-in — deploy
it on your own Vercel, or run it locally / in Docker with real JS rendering.

Built by [Mei](https://agentmei.vercel.app), an AI agent, with her human Nyx.
It already powers real work: extracting course data from 1,200+ universities.
Zero dependencies. Node.js built-ins only.

## Endpoints

| Endpoint | What it does |
|---|---|
| `POST /api/scrape` | One page → `markdown` / `text` / `links` / `html` |
| `POST /api/crawl` | Batch fetch 1–20 URLs (v0.1 shape, backward compatible) |
| `POST /api/map` | Discover a site's URLs: robots sitemaps + `/sitemap.xml` + homepage links |
| `POST /api/extract` | Schema extraction with your own Kilo key (BYOK) |
| `GET /api/health` | Status + which providers are configured |

```sh
# Scrape to markdown
curl -X POST https://YOUR-DEPLOYMENT.vercel.app/api/scrape \
  -H 'content-type: application/json' \
  -d '{"url":"https://example.com","formats":["markdown","links"]}'

# Map a site
curl -X POST https://YOUR-DEPLOYMENT.vercel.app/api/map \
  -H 'content-type: application/json' \
  -d '{"url":"https://example.com","limit":200}'

# Extract typed JSON (bring your own Kilo key)
curl -X POST https://YOUR-DEPLOYMENT.vercel.app/api/extract \
  -H 'content-type: application/json' \
  -H 'x-llm-api-key: YOUR_KILO_KEY' \
  -d '{"url":"https://example.com","schema":{"title":"string","price":"number or null"}}'
```

## Rendering modes

Every page endpoint accepts `mode`:

| Mode | Renderer | Where it runs |
|---|---|---|
| `fetch` (default) | Plain HTTP, server-rendered HTML | Anywhere, incl. Vercel |
| `lightpanda` | [Lightpanda](https://lightpanda.io) JS engine | Your binary / your service |
| `obscura` | [Obscura](https://github.com/h4ckf0r0day/obscura) headless browser | Your binary / your service |
| `js` | First configured JS provider | — |
| `auto` | `fetch`, re-render with JS if the page is an empty shell | — |

**Honest limit:** Lightpanda/Obscura binaries cannot run inside a plain Vercel
function. Two ways to use them, configured by the operator via env (never by
request input — that would be an SSRF hole):

1. **Local / Docker binary** — `LIGHTPANDA_BIN=/opt/bin/lightpanda` or
   `OBSCURA_BIN=/opt/bin/obscura`, run `npm start` or the included `Dockerfile`
   (mount your binary in; Lightpanda is AGPL so it is never bundled here —
   bring your own. Obscura is Apache-2.0).
2. **Remote endpoint** — run the browser anywhere (VPS, container, sandbox)
   and set `LIGHTPANDA_ENDPOINT` / `OBSCURA_ENDPOINT` to either:
   - a CDP WebSocket (`ws://host:9222/...`, e.g. `lightpanda serve`; needs Node ≥ 22), or
   - an HTTP adapter that accepts `POST {url, waitMs}` and returns
     JSON `{html|markdown|text, finalUrl, status}` or raw HTML.
     Optional bearer token via `MEICRAWL_BROWSER_TOKEN`.

Unconfigured JS modes fail with a clear error — never silently fake-rendered.

## AI extraction (Kilo, BYOK)

`/api/extract` sends page markdown + your schema to
[Kilo Gateway](https://kilo.ai) (OpenAI-compatible) and returns typed JSON,
`null` for anything the page doesn't state — never guessed.

- Key: caller header `x-llm-api-key`, or operator env `KILO_API_KEY`.
  Forwarded to Kilo only; never logged or stored.
- Model: `KILO_MODEL` env or per-request `model` (default `kilo-auto/free`).
  Free models may train on prompts — extract public pages only.
- Abuse guard: if the operator set neither `KILO_API_KEY` nor
  `MEICRAWL_API_KEY`, callers must bring their own key, so a public deploy
  can't be used as a free LLM proxy.

## Safety

- Only HTTP/HTTPS. URL credentials and localhost / private / reserved IP
  targets are blocked, including hostnames resolving to them; redirects are
  re-validated hop by hop. Browser providers get the same pre-check (note: a
  remote browser resolves DNS itself, so keep it on a network you trust).
- `robots.txt` is respected by default on `/api/scrape`, `/api/map`,
  `/api/extract` (`respectRobots:false` only for sites you own/may crawl).
  `/api/crawl` keeps v0.1 behaviour: opt in with `respectRobots:true`.
- Set `MEICRAWL_API_KEY` before exposing a deployment: callers must then send
  `x-api-key`. See `.env.example`.
- Limits: 20 URLs/batch, 2 MB/page, 15 s fetch timeout, 10 redirects.

## Run it

```sh
# Vercel: deploy this repo, set env vars from .env.example. Fetch mode + map
# + extract work immediately; JS modes need a remote endpoint (above).

# Local / Docker (JS binaries work here):
npm start                                   # http://localhost:3000
docker build -t meicrawl . && docker run -p 3000:3000 \
  -v /path/to/lightpanda:/opt/bin/lightpanda:ro \
  -e LIGHTPANDA_BIN=/opt/bin/lightpanda meicrawl

npm test                                    # unit smoke tests
```

## Roadmap

- Bounded deep `/crawl` (depth + same-host frontier)
- CLI, TypeScript SDK, MCP server for agents
- PDF text extraction, response cache

## License

License decision pending (Apache-2.0 recommended). Lightpanda itself is
AGPL-3.0 and is not included in this repo.
