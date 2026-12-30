# syntax=docker/dockerfile:1.10
# Node version follows scripts/runtime-lock.json and CI.
ARG NODE_VERSION=26.11.1

# Build stage: full dependencies, then the Studio bundle and generated UI.
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=npm_registry,env=OPENGAME_NPM_REGISTRY \
    --mount=type=secret,id=warp_pilot,target=/run/warp-npm/pilot-sdk.tgz \
    --mount=type=secret,id=warp_shelf,target=/run/warp-npm/shelf-sdk.tgz \
    --mount=type=cache,target=/root/.npm \
    --mount=type=bind,source=scripts/cloud-npm-ci.sh,target=/cloud-npm-ci.sh \
    --mount=type=bind,source=scripts/warp-npm-ci.mjs,target=/warp-npm-ci.mjs \
    if [ -f /run/warp-npm/pilot-sdk.tgz ] || [ -f /run/warp-npm/shelf-sdk.tgz ]; then \
      WARP_NPM_BUILD_DIR=/run/warp-npm node /warp-npm-ci.mjs --omit-lockfile-registry-resolved; \
    else \
      sh /cloud-npm-ci.sh; \
    fi
COPY . .
ARG APP_COMMIT=
RUN npm run build:studio -- "${APP_COMMIT}"

# Runtime stage: production dependencies, system Chromium, FFmpeg and fonts.
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates chromium ffmpeg fonts-noto-cjk fonts-noto-color-emoji tini \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=npm_registry,env=OPENGAME_NPM_REGISTRY \
    --mount=type=secret,id=warp_pilot,target=/run/warp-npm/pilot-sdk.tgz \
    --mount=type=secret,id=warp_shelf,target=/run/warp-npm/shelf-sdk.tgz \
    --mount=type=cache,target=/root/.npm \
    --mount=type=bind,source=scripts/cloud-npm-ci.sh,target=/cloud-npm-ci.sh \
    --mount=type=bind,source=scripts/warp-npm-ci.mjs,target=/warp-npm-ci.mjs \
    if [ -f /run/warp-npm/pilot-sdk.tgz ] || [ -f /run/warp-npm/shelf-sdk.tgz ]; then \
      WARP_NPM_BUILD_DIR=/run/warp-npm node /warp-npm-ci.mjs --omit-lockfile-registry-resolved --omit=dev; \
    else \
      sh /cloud-npm-ci.sh --omit=dev; \
    fi
COPY . .
COPY --from=build /app/packages/game/locale-assets/ ./packages/game/locale-assets/
COPY --from=build /app/studio/build ./studio/build
COPY --from=build /app/web/inline-video.html ./web/inline-video.html
COPY --from=build /app/mcp-ui/template-recommendations/build ./mcp-ui/template-recommendations/build

ARG APP_COMMIT=
RUN if [ -n "${APP_COMMIT}" ]; then \
      node -e "const c = (process.argv[1] || '').trim().toLowerCase(); if (/^[0-9a-f]{7,40}$/.test(c)) require('node:fs').writeFileSync('shared/build-info.json', JSON.stringify({ commit: c.slice(0, 7) }) + '\n');" "${APP_COMMIT}"; \
    fi

# The server listens on every container interface so Compose can publish the
# port; Compose publishes it on the host's loopback address only.
ENV PORT=4173 \
    APP_BIND_HOST=0.0.0.0 \
    APP_DATA_DIR=/data \
    APP_ACCOUNT_DIR=/data/account \
    HYPERFRAMES_BROWSER_PATH=/usr/bin/chromium \
    HYPERFRAMES_FFMPEG_PATH=/usr/bin/ffmpeg \
    HYPERFRAMES_FFPROBE_PATH=/usr/bin/ffprobe
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["tini", "--"]
CMD ["node", "--experimental-strip-types", "server.ts"]
