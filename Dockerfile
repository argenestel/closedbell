# ClosedBell desk agent. Secrets are never baked in: mount the .env files read-only and the books on a volume.
#   docker compose up -d        (see compose.yaml; Tailscale Funnel publishes it)
FROM node:22-slim AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/agent/package.json apps/agent/
RUN pnpm install --frozen-lockfile --filter @closedbell/agent...

FROM node:22-slim
ENV NODE_ENV=production \
    NODE_OPTIONS=--max-old-space-size=448 \
    PORT=8787 \
    HOST=127.0.0.1
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=deps --chown=node:node /app/apps/agent/node_modules ./apps/agent/node_modules
COPY --chown=node:node package.json pnpm-workspace.yaml ./
COPY --chown=node:node apps/agent/package.json apps/agent/tsconfig.json apps/agent/
COPY --chown=node:node apps/agent/src apps/agent/src
COPY --chown=node:node apps/agent/config apps/agent/config
RUN mkdir -p apps/agent/data && chown node:node apps/agent/data
USER node
WORKDIR /app/apps/agent
VOLUME /app/apps/agent/data
HEALTHCHECK --interval=60s --timeout=10s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--import", "tsx", "src/server.ts"]
