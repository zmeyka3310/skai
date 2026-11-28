FROM docker.io/library/node:24-bookworm-slim

WORKDIR /app
RUN npm install --global @deepseek-ai/dsh@0.2.2-rc.5

ENV DSH_BIN=/usr/local/bin/dsh \
    DSH_ROOT=/usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai \
    HOST=0.0.0.0 \
    PORT=8099

COPY --chown=node:node package.json ./
COPY --chown=node:node mode-plugin/index.js mode-plugin/package.json mode-plugin/cordis.patch.yml ./mode-plugin/
COPY scripts/patch-dsh-openrouter.mjs scripts/test-provider-usage.mjs ./scripts/
RUN node scripts/patch-dsh-openrouter.mjs && node --test scripts/test-provider-usage.mjs
COPY --chown=node:node scripts/bootstrap.mjs ./scripts/
COPY --chown=node:node src/*.js ./src/
RUN chown node:node /app

USER node
RUN node scripts/bootstrap.mjs

EXPOSE 8099
CMD ["node", "src/server.js"]
