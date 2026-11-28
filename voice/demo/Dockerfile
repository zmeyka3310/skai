FROM node:24-alpine
WORKDIR /app/voice/demo
COPY voice/demo/package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY voice/demo/server.mjs ./
COPY voice/demo/public ./public
COPY voice/http.mjs voice/wav.mjs ../
COPY entities.proto ../../
COPY client/src/mascot.json client/src/mascot-quiet.json client/src/mascot-think.json ../../client/src/
USER node
EXPOSE 3040
CMD ["node", "server.mjs"]
