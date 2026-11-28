FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY vite.config.js ./
COPY src ./src
RUN npm run build

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY deploy/default.conf /etc/nginx/conf.d/default.conf
# Та же страница, что показывает локальный стенд: одна страница в репозитории.
COPY site /usr/share/nginx/html
COPY --from=build /app/dist/inject.js /usr/share/nginx/html/inject.js
HEALTHCHECK --interval=15s --timeout=4s --retries=4 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/inject.js || exit 1
