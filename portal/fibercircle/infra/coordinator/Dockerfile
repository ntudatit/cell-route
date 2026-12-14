# Coordinator image. Build from the repository root:
#   docker build -f infra/coordinator/Dockerfile -t fibercircle-coordinator .
FROM node:24.19.0-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/coordinator ./apps/coordinator
COPY apps/web/package.json ./apps/web/package.json
RUN npm ci
RUN npm run ci:build:coordinator

FROM node:24.19.0-slim
ENV NODE_ENV=production
ENV CKB_NETWORK=testnet COORDINATOR_HOST=0.0.0.0 COORDINATOR_PORT=8081 COORDINATOR_DB_PATH=/data/coordinator.sqlite
WORKDIR /app
COPY --from=build /app /app
RUN useradd --system --uid 10001 app && mkdir -p /data && chown app /data
USER app
EXPOSE 8081
VOLUME ["/data"]
HEALTHCHECK --interval=5s --timeout=3s --start-period=5s --retries=5 CMD ["node", "-e", "fetch('http://127.0.0.1:8081/health').then(async r => { if (!r.ok || (await r.json()).network !== 'testnet') process.exitCode = 1; }).catch(() => { process.exitCode = 1; })"]
CMD ["node", "apps/coordinator/dist/index.js"]
