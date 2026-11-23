# syntax=docker/dockerfile:1
# shipwise in one image: the page (workflow canvas, runs, sessions) and the CLI. Mount your
# repo at its own path and run it there:
#
#   docker run --rm -it -p 127.0.0.1:4317:4317 -v "$PWD:$PWD" -w "$PWD" ghcr.io/bantonlab/shipwise
#
# The server uses Node built-ins only and the page is prebuilt (ui/dist), so nothing is
# installed. It holds no Claude login and runs no agents; /shipwise runs happen in your own
# Claude Code. The README has the full command, with sessions and installed skills.
FROM node:22-alpine
ARG IMAGE=ghcr.io/bantonlab/shipwise:latest
LABEL org.opencontainers.image.source="https://github.com/bantonlab/shipwise" \
      org.opencontainers.image.description="Claude Code workflows on a canvas, run on a task" \
      org.opencontainers.image.licenses="MIT"
WORKDIR /opt/shipwise
COPY package.json LICENSE ./
COPY bin bin
COPY lib lib
COPY ui/dist ui/dist
COPY templates templates
# HOME is writable for any --user; Claude Code's folder, if you mount it, goes at /claude
ENV NODE_ENV=production \
    HOME=/tmp \
    CLAUDE_CONFIG_DIR=/claude \
    SHIPWISE_IN_DOCKER=1 \
    SHIPWISE_IMAGE=$IMAGE
USER node
WORKDIR /work
EXPOSE 4317
ENTRYPOINT ["node", "/opt/shipwise/bin/shipwise.js"]
CMD ["ui"]
