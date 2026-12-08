# syntax=docker/dockerfile:1
# The API and the worker: the same image, with different commands (the Compose picks).
# Build from the monorepo ROOT: docker build -f apps/api/Dockerfile .

FROM node:24.12.0-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo

# --- dependencies, and a copy of only what the API uses (`pnpm deploy`)
FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY packages/contract/package.json packages/contract/
# The pnpm store cache survives between builds: only what changed is downloaded.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter @comanda/api...
COPY packages/contract packages/contract
COPY apps/api apps/api
# `deploy` gathers the API with its production dependencies (`contract` included) in a
# folder of its own, without the rest of the monorepo.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm deploy --filter @comanda/api --prod --legacy /out

# --- final image: only Node, the code and the production dependencies
FROM node:24.12.0-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
# Never as root: if someone exploits the API, they do not own the container.
USER node
EXPOSE 3001
# No build step: tsx transforms the TypeScript at startup (project convention).
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node_modules/.bin/tsx", "src/main.api.ts"]
