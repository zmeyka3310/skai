FROM docker.io/library/node:22-bookworm-slim AS build
WORKDIR /repo/middleware

COPY middleware/package.json middleware/package-lock.json ./
RUN npm ci

COPY entities.proto /repo/entities.proto
COPY middleware/nitro.config.ts middleware/tsconfig.json ./
COPY middleware/scripts/generate-proto.mjs ./scripts/
COPY middleware/server/error.ts ./server/
COPY middleware/server/lib/*.ts ./server/lib/
COPY middleware/server/routes/*.ts ./server/routes/
RUN npm run build

FROM docker.io/library/node:22-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    NITRO_HOST=0.0.0.0 \
    NITRO_PORT=3000 \
    MIDDLEWARE_SESSION_DIR=/var/lib/skai/sessions

RUN install -d -m 0700 -o node -g node /var/lib/skai/sessions
COPY --from=build /repo/middleware/.output/ ./.output/

USER node
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
