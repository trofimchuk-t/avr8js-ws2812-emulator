# API server (packages/server): projects and the /api/compile proxy. No toolchain: sketches are
# built by the compile service (Dockerfile.compiler).
FROM node:24-slim

RUN corepack enable

# The user and the data path stay as they were when this image also compiled, so existing
# `projects` volumes keep their owner.
RUN useradd --create-home --shell /usr/sbin/nologin builder
USER builder
WORKDIR /home/builder/app

# Workspaces: every workspace's package.json must be present for a frozen-lockfile install.
# The web app and the compile service are not needed here, so their manifests are stubs.
COPY --chown=builder package.json yarn.lock ./
COPY --chown=builder packages/engine/package.json ./packages/engine/
COPY --chown=builder packages/server/package.json ./packages/server/
RUN for p in web compiler; do \
      mkdir -p packages/$p \
      && echo "{\"name\":\"@avr8js-ws2812/$p\",\"version\":\"0.0.0\",\"private\":true}" > packages/$p/package.json; \
    done \
    && yarn install --frozen-lockfile --production \
    && yarn cache clean
COPY --chown=builder packages/engine ./packages/engine
COPY --chown=builder packages/server ./packages/server

# Projects (SQLite + sketch files) live here; mount a volume to keep them.
# Created here so the volume is owned by builder, not root.
RUN mkdir -p /home/builder/data
ENV HOST=0.0.0.0 PORT=3001 DATA_DIR=/home/builder/data COMPILER_URL=http://compiler:3002
VOLUME /home/builder/data
EXPOSE 3001
WORKDIR /home/builder/app/packages/server
CMD ["node", "main.ts"]
