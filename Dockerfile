# MeiCrawl local/Docker mode. Zero dependencies.
# JS rendering: mount your own Lightpanda (AGPL, not bundled) and/or Obscura
# binary and point LIGHTPANDA_BIN / OBSCURA_BIN at it, e.g.
#   docker run -p 3000:3000 -v /path/to/lightpanda:/opt/bin/lightpanda:ro \
#     -e LIGHTPANDA_BIN=/opt/bin/lightpanda meicrawl
FROM node:22-alpine
WORKDIR /app
COPY package.json server.js index.html ./
COPY api ./api
COPY lib ./lib
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]
