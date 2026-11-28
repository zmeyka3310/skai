FROM docker.io/library/node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY nuxt.config.ts ./
COPY app ./app
COPY server ./server
RUN npm run build

FROM docker.io/library/node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NITRO_HOST=0.0.0.0 NITRO_PORT=3030
COPY --from=build --chown=node:node /app/.output ./.output
USER node
EXPOSE 3030
CMD ["node", ".output/server/index.mjs"]
