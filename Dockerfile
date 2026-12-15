# Multi-stage Dockerfile for Neto Settlement API + Fiber v0.10.1 Pudge Testnet Cluster
FROM node:22-bookworm-slim AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.33.3 --activate
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY server/package.json server/
COPY client/package.json client/
RUN pnpm install --frozen-lockfile

COPY server/ server/
COPY client/ client/
COPY evidence/ evidence/
RUN pnpm --filter @neto/server build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates tar && rm -rf /var/lib/apt/lists/*

# Install official Nervos Fiber Network v0.10.1 Linux portable binary
RUN mkdir -p /app/bin && \
    curl -fsSL https://github.com/nervosnetwork/fiber/releases/download/v0.10.1/fnn_v0.10.1-x86_64-linux-portable.tar.gz \
      | tar -xz -C /app/bin && \
    chmod +x /app/bin/fnn

RUN corepack enable && corepack prepare pnpm@10.33.3 --activate
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY server/package.json server/
COPY client/package.json client/
RUN pnpm install --frozen-lockfile --prod

COPY --from=builder /app/server/dist ./server/dist
COPY evidence/ ./evidence/
COPY scripts/own-carrier-settle.mjs ./scripts/own-carrier-settle.mjs

ENV NODE_ENV=production
ENV PORT=4000
ENV HOST=0.0.0.0

EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD curl -fsS http://127.0.0.1:4000/api/health || exit 1
CMD ["node", "server/dist/index.js"]
