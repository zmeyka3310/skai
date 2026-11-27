# Temporary Dsh mock for container build and networking checks only.
FROM docker.io/library/node:22-bookworm-slim
WORKDIR /app
COPY mock.mjs ./mock.mjs
USER node
EXPOSE 4000
CMD ["node", "mock.mjs"]
