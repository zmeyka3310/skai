FROM node:24-alpine
WORKDIR /app
COPY service.mjs http.mjs wav.mjs ./
COPY demo/public/speech-limits.mjs ./demo/public/
USER node
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --retries=5 CMD ["node", "-e", "fetch('http://127.0.0.1:8080/health').then(r=>{if(!r.ok)process.exitCode=1}).catch(()=>{process.exitCode=1})"]
CMD ["node", "service.mjs"]
