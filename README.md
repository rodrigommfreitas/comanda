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

## Ver o sistema a correr (tudo em Docker)

Só precisa de Docker. Constrói as imagens, sobe duas instâncias da API atrás do Caddy, o
worker, o web e os serviços de dados, e cria os dados de demonstração:

```bash
docker compose -f infra/docker-compose.yml --profile full up -d --build --wait
```

Depois, abrir http://localhost:8080 (ou https://localhost:8443). Para parar:
`docker compose -f infra/docker-compose.yml --profile dev --profile full down` (os dois perfis: não fica nenhum contentor órfão). Com pnpm instalado, o
mesmo é `pnpm full:up` / `pnpm full:down`.

Cada resposta da API traz o cabeçalho `X-Comanda-Instance` (`api-1` ou `api-2`): o Caddy
reparte os pedidos pelas duas, e os avisos em tempo real passam de uma para a outra pelo
Redis. Para ver que o sistema aguenta a falta de uma instância:
`docker compose -f infra/docker-compose.yml stop api-2`.

## Desenvolver (recarregamento automático)

Os dois modos usam as mesmas portas: parar um antes de subir o outro.

```bash
corepack enable
pnpm install
cp .env.example .env
pnpm infra:up      # MongoDB (replica set), Redis, S3 (versitygw) e Caddy; espera até estarem saudáveis
pnpm seed          # organização de demonstração (pode correr-se várias vezes)
pnpm dev           # API em :3001, worker e web em :3000, com recarregamento automático
```

Contas de demonstração criadas pelo `pnpm seed` (palavra-passe de teste `comanda-demo`):

| Email | Papel |
| --- | --- |
| `dono@demo.comanda` | Dona da organização "Comanda Burgers" (lojas Centro e Aeroporto) |
| `menu@demo.comanda` | Gestora de menu (catálogo, preços e publicar) |
| `analista@demo.comanda` | Analista (relatórios de todas as lojas, sem alterar nada) |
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
| http://localhost:8025 | Mailpit: os emails enviados pela API (recuperar a palavra-passe) |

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
| `pnpm test:e2e` | Playwright contra o Caddy (com `pnpm infra:up` arranca o `pnpm dev` se não estiver a correr; com `pnpm full:up` usa os contentores) |
| `pnpm seed` | Dados de demonstração |
| `pnpm seed:history` | 30 dias de pedidos para os relatórios (depois do `pnpm seed`) |
| `pnpm explain` | Mede os índices com `explain` e reescreve `docs/indexes.md` |
| `pnpm openapi` | Regenera `apps/api/openapi.json` (a CI falha se estiver desatualizado) |
| `pnpm infra:up` / `pnpm infra:down` | Sobe / desce a infraestrutura de desenvolvimento em Docker |
| `pnpm full:up` / `pnpm full:down` | Sobe / desce tudo em contentores (duas APIs, worker, web) |
| `pnpm stripe:secret` / `pnpm stripe:listen` | Stripe CLI: mostra o segredo do webhook / reencaminha os webhooks da Stripe de teste para o Caddy |

## Sem rede e avisos (Service Worker)

O menu online e o quiosque registam `apps/web/public/sw.js`, escrito à mão:

| Pedido | Estratégia | Porquê |
| --- | --- | --- |
| Menu público (`/api/menus/…`, `/api/stores/:sid/menu`) e as páginas do menu e do quiosque | Rede primeiro; a cópia guardada só sem rede | O menu muda (esgotados, versões novas) |
| Fotos (`/api/images/…`) | Cache primeiro, até 200 | Uma foto nova tem um id novo: nunca mudam |
| `/_next/static/…` (só em produção) | Cache primeiro | Os nomes têm um hash do conteúdo |
| Tudo o resto (pedidos, pagamentos, sessão, SSE, backoffice) | O Service Worker não se mete | Dados privados, que mudam, ou que nunca acabam |

Sem rede, o quiosque mostra "Temporariamente indisponível" e desliga os botões de pagar; o menu online avisa que pode estar desatualizado e não deixa ir ao checkout. Para ver: abrir `/demo/centro`, e nas DevTools (Network) escolher "Offline" e recarregar.

Na página do pedido (`/o/<id>`), "Avisar-me quando estiver pronto" pede autorização para avisos; quando o pedido fica pronto com a página escondida (outro separador), aparece um aviso, e tocar nele volta ao pedido. Funciona com a página aberta; com o separador fechado seria preciso Web Push (não está feito: ver `docs/plano.md`).

## Emails (recuperar a palavra-passe)

A API envia os emails por SMTP (`SMTP_URL`). No Compose é o **Mailpit**: o email é enviado a sério, mas fica preso no Mailpit, e vê-se em http://localhost:8025. Para experimentar: em "Entrar", "Esqueci-me da palavra-passe", com uma conta de demonstração, e abrir o link do email no Mailpit.

Para enviar para caixas de correio reais, basta apontar `SMTP_URL` a um serviço de email (vários têm um plano gratuito) e pôr em `PUBLIC_URL` o endereço público do site: os links dos emails usam-no, e nunca o cabeçalho `Host` do pedido.

## Pagamentos: simulado ou Stripe de teste

Por omissão, o pedido online paga no **fornecedor simulado** (`/pay/<id>`, "Aceitar" ou "Recusar"), que assina o webhook como a Stripe. O quiosque usa sempre o simulado, a fazer de terminal de cartões. Na caixa, regista-se o pagamento.

Para o pedido online pagar na **Stripe em modo de teste** (gratuito, sem dinheiro real):

1. Criar uma conta em stripe.com (fica em modo de teste) e copiar a chave `sk_test_…` (Developers → API keys) para `STRIPE_SECRET_KEY` no `.env`.
2. `pnpm stripe:secret` mostra o `whsec_…`; copiá-lo para `STRIPE_WEBHOOK_SECRET` no `.env`.
3. `pnpm stripe:listen` arranca a Stripe CLI, que recebe os webhooks pela internet e os entrega ao Caddy em `localhost:8080` (`docker compose -f infra/docker-compose.yml logs stripe` mostra cada entrega).
4. Reiniciar o `pnpm dev` (ou `pnpm full:up`). Pagar com o cartão `4242 4242 4242 4242`, qualquer data futura e qualquer CVC; `4000 0000 0000 0002` é recusado.

Voltar da Stripe para `/o/<id>` não marca nada como pago: o pedido só passa a pago quando chega o webhook, com a assinatura verificada. Os reembolsos de um pedido pago na Stripe vão à Stripe, e veem-se no painel de teste. A app recusa chaves `sk_live_`.

## Política das lojas e vista de volume

- **Desativar produtos numa loja:** o dono decide, no cartão da organização em `/admin`, se os gerentes podem desativar produtos na sua loja ("Produtos de …"). Um produto desativado sai do menu online, do quiosque e da caixa; os preços continuam a vir da tabela da loja. Diferente de "esgotado", que é uma falta de agora (caixa e cozinha). Fica na auditoria.
- **Vista de volume:** em `/kitchen`, "Volume: Fritadeira" mostra quantas batatas e nuggets se pediram nos últimos 10 minutos e na última hora, para orientar os lotes. Atualiza-se em direto a cada pedido pago.

## Contas de cliente

Quem pede online com sessão iniciada encontra o pedido em **A minha conta** (`/account`): o histórico em todas as cadeias, "Repetir" (os mesmos itens no carrinho, com os preços de hoje) e o acompanhamento noutro aparelho. Lá também se apaga a conta: os pedidos ficam nas lojas, mas sem nome nem email. Os dados dos convidados (sem conta) são anonimizados pelo worker ao fim de 90 dias.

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
