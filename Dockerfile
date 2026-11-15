# syntax=docker/dockerfile:1
# sgb-orchestrator image: the sgb CLI and the dashboard. Claude Code and the engine runs stay on
# the host (see templates/docker/sgb), so this image holds no Claude login and needs no network.
#
#   docker build -t sgb-orchestrator .
#   docker build --target ui-dist --output dashboard/dist .   # rebuild dashboard/dist, no local node_modules

# ── UI build (dev dependencies live only in this stage) ─────────────────────
FROM node:22-slim AS ui
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY dashboard/ui dashboard/ui
RUN npx vite build --config dashboard/ui/vite.config.js

FROM scratch AS ui-dist
COPY --from=ui /src/dashboard/dist /

# ── runtime ─────────────────────────────────────────────────────────────────
FROM node:22-alpine
RUN apk add --no-cache git \
 && git config --system safe.directory '*' \
 && git config --system user.useConfigOnly true
WORKDIR /opt/sgb
COPY package.json LICENSE ./
COPY engine engine
COPY setup setup
COPY templates templates
COPY dashboard/server.js dashboard/server.js
COPY --from=ui /src/dashboard/dist dashboard/dist
ENV SGB_IN_CONTAINER=1 NODE_ENV=production
LABEL org.opencontainers.image.source="https://github.com/bantonlab/sgb-orchestrator" \
      org.opencontainers.image.description="sgb-orchestrator CLI and dashboard" \
      org.opencontainers.image.licenses="MIT"
USER node
WORKDIR /work
ENTRYPOINT ["node", "/opt/sgb/engine/sgb.js"]
CMD ["--help"]
