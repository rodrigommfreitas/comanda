# Comanda

Plataforma multi-inquilino de pedidos e cozinha em tempo real para cadeias de serviço rápido.
Projeto de Programação Avançada para a Internet (MEI, ESTSetúbal).

- Plano: [`docs/plano.md`](docs/plano.md)
- Decisões de arquitetura: [`docs/adr/`](docs/adr/README.md)
- Documentação da API: [`apps/api/openapi.json`](apps/api/openapi.json), e Swagger UI em `/api/docs` com a API a correr

## Requisitos

- Node.js 24 (ver `.nvmrc`)
- pnpm, ativado pelo Corepack: `corepack enable` (a versão vem de `packageManager` no `package.json`)
- Docker (com Compose)

## Arrancar a partir de um clone limpo

```bash
corepack enable
pnpm install
cp .env.example .env
pnpm infra:up      # MongoDB (replica set), Redis e Caddy; espera até estarem saudáveis
pnpm seed          # organização de demonstração (pode correr-se várias vezes)
pnpm dev           # API em :3001, worker e web em :3000, com recarregamento automático
```

Contas de demonstração criadas pelo `pnpm seed` (palavra-passe de teste `comanda-demo`):

| Email | Papel |
| --- | --- |
| `dono@demo.comanda` | Dona da organização "Comanda Burgers" (lojas Centro e Aeroporto) |
| `gerente@demo.comanda` | Gerente da loja Centro |
| `caixa@demo.comanda` | Operador de caixa na loja Centro |
| `cozinha@demo.comanda` | Cozinha na loja Centro |

Abrir:

| Endereço | O quê |
| --- | --- |
| https://localhost:8443 | Site e API pela mesma origem, via Caddy (HTTPS + HTTP/2) |
| http://localhost:8080 | O mesmo, em HTTP simples |
| http://localhost:3000 | Next.js direto (encaminha `/api` para a API) |
| http://localhost:3001/api/docs | Swagger UI |

O Caddy usa um certificado da sua própria CA local. Para o browser confiar nele:

```bash
docker compose -f infra/docker-compose.yml cp caddy:/data/caddy/pki/authorities/local/root.crt ./caddy-root.crt
```

e importar `caddy-root.crt` como autoridade de confiança (no macOS, no Keychain Access).

## Comandos

| Comando | O que faz |
| --- | --- |
| `pnpm dev` | API, worker e web com recarregamento automático |
| `pnpm --filter @comanda/api dev:worker` | Processo worker |
| `pnpm check` | ESLint + Prettier + `tsc` em todos os pacotes (tem de passar antes de cada commit) |
| `pnpm test` | Testes (Vitest; a API usa `inject` contra um MongoDB 9 em memória, em replica set) |
| `pnpm test:e2e` | Playwright contra o Caddy (precisa de `pnpm infra:up`; arranca o `pnpm dev` se não estiver a correr) |
| `pnpm seed` | Dados de demonstração |
| `pnpm openapi` | Regenera `apps/api/openapi.json` (a CI falha se estiver desatualizado) |
| `pnpm infra:up` / `pnpm infra:down` | Sobe / desce a infraestrutura em Docker |

## Estrutura

```
apps/api/            Fastify + TypeBox + Mongoose (main.api.ts e main.worker.ts)
apps/web/            Next.js: online, quiosque, caixa, KDS, ecrã de estado, backoffice
packages/contract/   esquemas TypeBox partilhados (o contrato)
packages/ui/         tokens do Tailwind 4 e componentes shadcn/ui (Base UI)
e2e/                 testes Playwright
infra/               docker-compose e Caddyfile
docs/                plano, ADRs e referência
```
