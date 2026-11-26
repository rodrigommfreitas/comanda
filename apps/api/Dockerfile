# syntax=docker/dockerfile:1
# A API e o worker: a mesma imagem, com comandos diferentes (o Compose escolhe).
# Construir a partir da RAIZ do monorepo: docker build -f apps/api/Dockerfile .

FROM node:24.12.0-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo

# --- dependências e cópia só do que a API usa (`pnpm deploy`)
FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY packages/contract/package.json packages/contract/
# A cache do armazém do pnpm sobrevive entre builds: só se descarrega o que mudou.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --filter @comanda/api...
COPY packages/contract packages/contract
COPY apps/api apps/api
# `deploy` junta a API com as suas dependências de produção (o `contract` incluído) numa
# pasta própria, sem o resto do monorepo.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm deploy --filter @comanda/api --prod --legacy /out

# --- imagem final: só Node, o código e as dependências de produção
FROM node:24.12.0-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
# Nunca como root: se alguém explorar a API, não é dono do contentor.
USER node
EXPOSE 3001
# Sem passo de build: o tsx transforma o TypeScript ao arrancar (convenção do projeto).
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node_modules/.bin/tsx", "src/main.api.ts"]
