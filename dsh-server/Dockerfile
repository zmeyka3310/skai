FROM docker.io/library/node:24-bookworm-slim

WORKDIR /app
ARG TARGETARCH
RUN --mount=type=cache,id=skai-dsh-server-npm-${TARGETARCH},target=/root/.npm,sharing=locked \
    npm install --global @deepseek-ai/dsh@0.2.2-rc.5

ENV DSH_BIN=/usr/local/bin/dsh \
    DSH_ROOT=/usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai \
    HOST=0.0.0.0 \
    PORT=8099

COPY scripts/patch-dsh-openrouter.mjs scripts/test-provider-usage.mjs ./scripts/
RUN node scripts/patch-dsh-openrouter.mjs && node --test scripts/test-provider-usage.mjs \
    && chown node:node /app

COPY --chown=node:node mode-plugin/index.js mode-plugin/package.json mode-plugin/cordis.patch.yml ./mode-plugin/
COPY --chown=node:node scripts/bootstrap.mjs ./scripts/
USER node
RUN mkdir /app/analytics /app/state /app/conversations /app/demo-conversations \
    && mkdir -m 700 /app/crm /app/desk && chmod 700 /app/conversations /app/demo-conversations
RUN node scripts/bootstrap.mjs

COPY --chown=node:node package.json ./
COPY --chown=node:node src/*.js ./src/
COPY --chown=node:node data/ ./data/

EXPOSE 8099
CMD ["node", "src/server.js"]
