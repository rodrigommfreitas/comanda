# Comanda

Plataforma multi-inquilino de pedidos e cozinha em tempo real para cadeias de serviço rápido.
Projeto de Programação Avançada para a Internet (MEI, ESTSetúbal). Entrega: 22 jan 2027. Discussão: 25–29 jan 2027.

O plano completo está em `docs/plano.md`. As decisões de arquitetura estão em `docs/adr/`. Lê o ADR relevante antes de mudar arquitetura.

## Comandos

> Mantém esta lista atualizada. Os que ainda não existem estão marcados com *(por fazer)*.

- `corepack enable && pnpm install`: instala o monorepo (pnpm fixado em `packageManager`)
- `pnpm infra:up` / `pnpm infra:down` (perfil `dev`): sobe/desce MongoDB (replica set), Redis, o armazenamento S3 (versitygw), o Mailpit (emails em http://localhost:8025) e Caddy em Docker
- `pnpm dev`: API (:3001), worker e web (:3000) com recarregamento automático (o worker sozinho: `pnpm --filter @comanda/api dev:worker`)
- `pnpm check`: ESLint + Prettier + `tsc` em todos os pacotes (tem de passar antes de cada commit)
- `pnpm test`: Vitest; a API usa inject contra MongoDB 9 em memória (replica set)
- `pnpm test:e2e`: Playwright contra o Caddy (`pnpm infra:up` antes); depois, contra o Compose completo
- `pnpm seed`: organização de demonstração com uma conta por papel, incluindo `menu@demo.comanda` (gestora de menu) e `analista@demo.comanda` (analista); palavra-passe `comanda-demo`
- `pnpm seed:history`: 30 dias de pedidos levantados nas duas lojas de demonstração, para os relatórios (determinístico e idempotente; depois do `pnpm seed`)
- `pnpm explain`: mede as consultas principais com e sem índice e reescreve `docs/indexes.md` (numa base de dados à parte, que apaga no fim)
- `pnpm openapi`: regenera `apps/api/openapi.json` (a CI falha se estiver desatualizado)
- `pnpm full:up` / `pnpm full:down` (= `docker compose -f infra/docker-compose.yml --profile full up -d --build --wait`): tudo em contentores, com `api-1` e `api-2` atrás do `caddy-full`, o worker, o web e o seed. Usa as mesmas portas que o modo de desenvolvimento: um de cada vez

## Convenções do bootstrap (nov 2026)

- **TypeScript 6.0**, e não o 7: o `typescript-eslint` só suporta `<6.1`.
- **Sem passo de build nos pacotes:** `contract` e `ui` exportam o `.ts` diretamente. A API corre com `tsx`, e o Next compila-os (`transpilePackages`).
- **Imports relativos com extensão `.ts`** (`allowImportingTsExtensions`, `erasableSyntaxOnly`): nada de `enum` nem de *parameter properties*.
- **O Fastify apaga as propriedades a mais em silêncio por omissão:** em `app.ts` está `removeAdditional: false`, para dar 400.
- **`Value.Parse` do TypeBox 1.x não converte nem aplica defaults** sem `correctiveParse`. Usa-se `Default → Convert → Clean → Check` (ver `config.ts`).
- **O Swagger UI está em `/api/docs`** e não em `/docs`, porque o Caddy só encaminha `/api` para a API.
- **O `shadcn add` gera `import { cn } from "cn"`** e instala o pacote `cn`. Troca-se por `@comanda/ui/lib/utils` e remove-se o pacote.
- **pnpm 12:** os scripts de instalação só correm para os pacotes em `allowBuilds` (`pnpm-workspace.yaml`).
- **Sessões com token próprio, e não `@fastify/session`:** o v11 guarda a "geração" da sessão em claro e o store fica difícil de explicar. Usa-se um cookie `comanda_session` com 32 bytes aleatórios, com o SHA-256 em `sessions` (TTL de 7 dias), e o login emite sempre um token novo (contra a fixação de sessão).
- **Os papéis vêm da base de dados em cada pedido** (`tenancy.service.access`). As guardas: sem papel → 404, papel sem a permissão → 403.
- **Teste de isolamento:** cada rota nova tem de entrar em `TENANT_ROUTES` ou em `NOT_TENANT_SCOPED` (`apps/api/test/isolation.test.ts`), senão a suíte falha.
- **Catálogo numa coleção própria:** as categorias, as posições, as tabelas de preços e o `activeMenuVersionId` vivem em `catalogs` (um documento por organização, `_id` = `organizationId`), e não em `organizations` como no §7 do plano, porque essa coleção é do `tenancy` (ADR 0003). A tabela da loja (`priceListId`) fica no documento da loja, e o `catalog` muda-a através da API pública do `tenancy`.
- **Os preços têm rota própria:** `PUT /orgs/:oid/products/:pid/prices` exige `price:edit`. A edição do produto (`catalog:edit`) não aceita preços (400).
- **Transações:** `inTransaction(fn)` em `platform/db/mongo.ts`. Com `transactionAsyncLocalStorage`, os repositórios não recebem a sessão. Dentro de uma transação, `Model.create([doc])` (com array).
- **Menu público:** `GET /api/menus/:orgSlug/:storeSlug`, com ETag = versão + tabela da loja, `Cache-Control: public, no-cache` e 304. Um produto sem preço na tabela da loja não aparece.
- **O acesso do convidado a um pedido é um cookie por pedido** (`comanda_order`, com o caminho preso a `/api/orders/<id>`, e o SHA-256 em `orders.accessTokenHash`). Não é um `Principal`: só dá acesso àquele pedido. Repetir a criação com o mesmo `Idempotency-Key` roda o token (a primeira resposta pode ter-se perdido).
- **Os preços de um pedido vêm só de `catalog.service.pricedMenu(storeId)`.** As regras dos grupos e a soma estão em `orders/pricing.ts`, uma função pura. O IVA é de 13%, incluído.
- **Pagamentos:** `PaymentProvider` com `FakePaymentProvider` (HMAC sobre `<timestamp>.<corpo em bruto>`). O simulador (`/api/fake-provider/...`) assina e entrega ao MESMO `handleWebhook`. O webhook tem um parser em bruto só no seu âmbito encapsulado. Dentro de uma transação, um erro de chave duplicada aborta-a, por isso apanha-se FORA do `inTransaction`. Os eventos de tempo real só se publicam depois do commit.
- **`ensureIndexes()` antes de servir** (no `main.api.ts` e nos testes): sem isto, numa base de dados nova, o índice único pode ainda não existir.
- **Tempo real:** o `SseHub` (`modules/realtime/sse.ts`) é o único que escreve nas ligações (`reply.hijack()`). Os canais são autorizados ao abrir (`channels.ts`), e o `preClose` fecha as ligações (sem isto, o `app.close()` ficava à espera). Os eventos são AVISOS mínimos: o ecrã lê o estado por REST na primeira abertura (e no `resync`) e a cada aviso. O `board` só recebe números.
- **Tickets:** criados em `markPaid` (`ticketsFor`, um por posição, só com os itens `made_to_order`). Todas as transições têm o estado de origem no filtro e usam `arrayFilters`; quando perdem a corrida, a resposta é 409.
- **Ecrãs operacionais** (`/kitchen?store=&station=` ou `&mode=assembly`, `/board?store=`, `/pos?store=`, `/kiosk`): com a sessão de uma pessoa da loja ou com um dispositivo emparelhado (o quiosque só com dispositivo). O relógio corre num Web Worker (`public/clock-worker.js`). O som só toca depois do botão "Ativar som" (política de autoplay).
- **Teclado no KDS:** botões nativos (Tab e Enter), e não atalhos de setas feitos à mão (regra 13). O drag and drop é um caminho extra, com exceção de lint justificada no código.
- **Tema escuro num contentor** (`className="dark …"`): leva também `text-foreground`, senão o texto herda a cor do `<body>` claro (o axe apanhou isto).
- **Atrás do Caddy:** `trustProxy` (`TRUST_PROXY`) para o `request.ip` ser o do cliente. O limite do login conta por IP e email, no `preHandler` (no `onRequest` o corpo ainda não foi lido).
- **Nos testes, o SSE precisa de `app.listen({ port: 0 })`** e de um cliente `fetch` (`test/helpers/sse.ts`): o `inject` não termina numa resposta sem fim. No teste de isolamento, as rotas de stream só testam o intruso.
- **Dispositivos:** o `Principal` é `user | device`. `accessForStore(resolver, principal, storeId)` resolve os dois (o dispositivo: `DEVICE_GRANTS` pelo tipo, só na sua loja); `canUseStation` limita o KDS de posição às suas posições (fila, tickets e canal). `requireUser`/`userIdOf` nas rotas só de pessoas. Emparelhar: código (hash) → aprovar (`device:manage`, numa transação) → o ECRÃ reclama a credencial (`comanda_device`, httpOnly, SHA-256 na base de dados). Revogar publica `principal.revoked` em `principals`, e o `SseHub` fecha as ligações desse principal.
- **Eventos que se podem perder:** se uma ação pode acontecer antes de a ligação SSE abrir (aprovar um código), o cliente tenta também no `onOpen` (ex.: `tryClaim`). Um aviso SSE nunca é a única forma de saber o estado.
- **Disponibilidade:** coleção `availability` (um documento por loja, com `version` no ETag do menu). O `catalog` e o `availability` dependem um do outro e ligam-se por funções em `createModules` (nada de imports em ciclo). Esgotado → `soldOut` no menu e 422 `sold_out` no pedido; o evento `product.availability` no canal `menu` faz `router.refresh()` no menu online.
- **`GET /stores/:sid/menu`:** o menu público pelo id da loja (quiosque, caixa, KDS).
- **Testes e2e com os dados de demonstração partilhados:** garantir o estado inicial (ex.: `uncheck()` antes de testar o esgotar), não assumi-lo. Uma execução que falha a meio pode deixar dados mudados.
- **Substituições de texto em ficheiros formatados:** confirmar sempre que o texto original existe (o Prettier parte as linhas). Uma substituição que falha em silêncio deixa o código a meio.
- **O e2e corre `pnpm seed` no `globalSetup`:** os testes do menu usam a organização `demo`.
- **Formulários:** a dica de um campo fica fora do `<label>`, ligada com `aria-describedby`, porque dentro do label entra no nome acessível (o Playwright e o axe apanharam isto).
- **EventBus em Redis** (`REDIS_URL`): a API e o worker publicam no mesmo bus, e um aviso do worker chega às ligações SSE abertas na API. Sem `REDIS_URL`, o bus fica em memória (testes). São precisas duas ligações ao Redis: uma em modo de subscrição não publica. **Só se faz SUBSCRIBE com a ligação `ready`, e repetem-se todos os canais em cada `ready`** (`autoResubscribe: false`): um SUBSCRIBE durante o `connect` fazia falhar a verificação do ioredis, que religava sem repor as subscrições, e o `principals` ficava perdido em silêncio. O teste do `RedisEventBus` só corre com `REDIS_URL` (na CI há um serviço Redis).
- **O canal do pedido vem de quem pede:** um quiosque emparelhado → `kiosk`; uma pessoa → `online`; a caixa tem a sua rota (`POST /stores/:sid/pos/orders`, `order:create` E `requireUser`, porque o quiosque também tem `order:create`). O `customer` é obrigatório só no online; `payAtCounter` só no quiosque (400 nos outros).
- **Prazos para pagar:** `PAYMENT_WINDOW_MS` (online 15 min, quiosque e caixa 10 min). O worker expira com `expireOneDue` (`findOneAndUpdate` com o estado de origem no filtro), SEM lock: duas cópias nunca expiram o mesmo pedido, e só quem ganha publica. É uma exceção documentada ao contexto de inquilino (tarefa do sistema).
- **Pagamento na caixa:** `POST /orders/:id/counter-payments` (rota separada da do fornecedor: outra autorização e outra resposta). Usa o MESMO `markPaid` do webhook, numa transação com o registo em `counterpayments` (índice único em `orderId`, `recordedBy`). A guarda da rota é `requireAuth` e a permissão verifica-se na loja do pedido, para um ecrã de outra loja ter 404 e não 403.
- **Pagamento que chega depois de expirar:** a intenção passa a `refunded` na transação e `provider.refund()` é chamado DEPOIS do commit (chamada externa).
- **`announce` está em `orders/events.ts`** (`createAnnouncer(bus)`), partilhado pela API e pelo worker.
- **Quiosque:** `ProductCard` com `cartKey` (cada ecrã o seu carrinho), `lang` (`lib/i18n.ts`, PT/EN com as mesmas chaves) e `touch` (≥ 64 px). A inatividade usa dois `setTimeout` no documento (`useInactivity`), e não o relógio do Web Worker, para o `page.clock` do Playwright a poder avançar. Fullscreen no primeiro toque; Wake Lock só em HTTPS.
- **E2E com dispositivos:** emparelhar tem limite por IP e por minuto. Um ficheiro emparelha UM ecrã no `beforeAll` e reutiliza o `storageState`. Correr a suíte várias vezes no mesmo minuto pode bater no limite (429 no `/pair`).
- **Números do dia repetem-se entre dias:** nos dados partilhados pode haver um "A-002" de ontem por acabar. No e2e, escolhe-se o botão ativo (`disabled: false`), não o primeiro.
- **Auditoria:** módulo `audit`, coleção `auditLog` só de inserção. O `AuditContext { actor, requestId }` passa-se EXPLICITAMENTE do handler (`auditContextOf(request)`) ao serviço, e `audit.record` chama-se DENTRO da transação da ação (falhe uma, não fica nenhuma). Auditam-se: preços, tabela da loja, publicar o menu, emparelhar e revogar ecrãs, pagamento na caixa, anular e reembolsar. O sistema também é ator (`systemAuditContext`: o seed, o reembolso de um pagamento tardio). Os nomes dos atores resolvem-se na leitura (`identity.userNames`).
- **Nunca `Promise.all` dentro de `inTransaction`:** duas operações em paralelo na mesma sessão tentam ambas abrir a transação, e o MongoDB recusa ("Only servers in a sharded cluster…"). Dentro da transação, uma operação de cada vez.
- **Anular** é `POST /orders/:id/transitions { action: 'cancel', reason }` (`order:refund`), mas quem o faz é o `payments` (num pedido pago devolve o resto): a rota do `orders` recebe a função `cancel` em `app.ts`, porque o `orders` não pode importar o `payments`. Decide-se se havia dinheiro pelo pedido DEPOIS da anulação (`paidAt`), não por uma leitura anterior.
- **Reembolsos:** `POST /orders/:id/refunds` (parcial, com motivo). O limite é atómico: `$expr` no filtro (`refundedCents + valor ≤ totalCents`). Pelo fornecedor se foi pago online ou no terminal do quiosque; pelo mesmo método se foi pago na caixa. A chamada ao fornecedor fica sempre depois do commit.
- **Filas com janela de 12 horas** (`QUEUE_WINDOW_MS`): cozinha, montagem, ecrã de estado e "prontos" da caixa só mostram pedidos pagos nas últimas 12 h (o índice `{ storeId, status, paidAt }` serve o intervalo). Os esquecidos de outros dias resolvem-se na lista da loja (`GET /stores/:sid/orders`, `/admin/orders?store=`).
- **Paginação por cursor** (`platform/cursor.ts`): base64url de `data|id`, ordenação `{ data: -1, _id: -1 }` e "depois deste" com `$or`; pede-se `limit + 1` para saber se há página seguinte. Um cursor estragado dá 400.
- **Um gerente de loja numa rota de organização tem 403, e não 404:** ter papel numa loja da organização já dá acesso a ela (sem permissões de organização).
- **Retoma do SSE (`Last-Event-ID`):** os módulos publicam pelo `RecordingEventBus` (`createRecordingBus`, em `createModules` e no worker), que dá a cada evento de uma loja um `seq` (`$inc` em `eventSequences`) e o guarda em `events` (TTL de 24 h) ANTES de publicar. Guarda quem publica, não quem subscreve (senão, com várias instâncias, ficava repetido). O `seq` vai como `id:`, nunca no `data:`. Canais guardados: os de uma loja (o 2.º segmento é a loja; por isso o canal do pedido é `order:<sid>:<oid>`); o `pairing` e o `principals` não.
- **No `SseHub`, a retoma subscreve primeiro e lê depois:** os avisos ao vivo ficam em espera enquanto se lê a base de dados, e descartam-se só os que FORAM reenviados (o conjunto dos seq, não o maior): dois avisos publicados ao mesmo tempo podem ficar gravados por ordem inversa à dos números. Intervalo apagado, id "do futuro" ou mais de 500 eventos → `resync`.
- **`useEventStream`:** `onOpen` corre na primeira abertura e no `resync`, NÃO a cada religação (confia-se na retoma). O emparelhamento passa `reloadOnReconnect: true` (o seu canal não se guarda).
- **Pedidos que criam coisas, num efeito do React:** o StrictMode monta duas vezes em desenvolvimento. Um pedido não idempotente (pedir um código de emparelhamento) partilha a promessa em curso (`startPairingOnce`), senão o cookie e o ecrã ficam com emparelhamentos diferentes.
- **E2E que corta a rede:** o `setOffline` do Playwright não corta uma ligação SSE já aberta. O `rede.spec.ts` para e arranca o Caddy (`docker compose stop/start caddy`), fala com a API diretamente em :3001 enquanto ele está parado, e corre num projeto `rede` à parte, depois de todos os outros. O `request.headers()` não mostra o `Last-Event-ID`: usa-se `allHeaders()`.
- **Convites** (`tenancy/team.ts`): token de 32 bytes, só o SHA-256 em `invites`, 72 h, uso único (`usedAt` no filtro: dois cliques → 200 e 410), presos ao email convidado (outra conta → 403). Usado ou expirado → 410; desconhecido → 404. Um gerente de loja só convida e remove caixa e cozinha. Aceitar renova a sessão (o `identity` faz-o, ligado em `app.ts` por `afterAccept`).
- **Remover um membro NÃO termina as suas sessões** (decisão da fatia E, diferente do plano.md): os papéis são lidos em cada pedido, por isso o REST perde o acesso logo; e publica-se `principal.revoked` com `storeIds`, que fecha só as ligações SSE dessa pessoa nessas lojas. O browser volta a ligar e a abertura volta a autorizar. Nunca se remove o último dono (condição no filtro do `$pull`).
- **Chaves das ligações SSE:** `user:<id>` e `session:<id>` (pessoa) ou `device:<id>` (`principalKeys`). Terminar uma sessão (gestão de sessões, logout, login por cima, aceitar um convite) fecha as ligações dessa sessão.
- **`?next=` no login e no registo:** só caminhos internos (`safeNext`: começa por `/`, nunca `//`), contra o open redirect.
- **E2E com contas partilhadas:** um teste que termina sessões ou muda papéis usa uma pessoa NOVA (registada no teste), senão desliga os outros testes que correm em paralelo com as contas de demonstração. Os nomes criados no teste levam um sufixo único.
- **Fotos dos produtos:** `ObjectStorage` (`platform/storage`): `S3ObjectStorage` com o SDK do S3 se houver `S3_ENDPOINT`, senão `MemoryObjectStorage` (testes). Em desenvolvimento é o **versitygw** do Compose (o MinIO saiu do Docker Hub). `ensureReady()` cria o bucket no arranque da API.
- **Envio da foto em bruto, e não multipart:** `PUT /orgs/:oid/products/:pid/image` com `Content-Type: image/jpeg|png|webp` (um só ficheiro, sem outros campos). O parser em bruto e o `bodyLimit` de 5 MB ficam num plugin encapsulado, tipado como `FastifyPluginAsyncTypebox` (um `async (x) => …` solto perde os tipos dos params). Sem `body` no esquema (o validador recusaria o Buffer): o `transform` do swagger acrescenta-o só à documentação.
- **O formato decide-se pelo conteúdo** (`sharp().metadata()`), nunca pelo `Content-Type`: um "PNG" que não é PNG → 415. O `sharp` converte de forma síncrona no pedido (3 larguras WebP 4:3, `rotate()` pelo EXIF, sem metadados na saída, `limitInputPixels`). A alternativa do plano (fila no worker) fica registada.
- **Uma foto nova tem um id novo** e as antigas não se apagam: as versões publicadas ainda as mostram, e o `GET /api/images/:id/:largura.webp` tem `Cache-Control: immutable` de um ano. A foto vive no rascunho (`imageId`), só chega às lojas ao publicar, e o `PUT` do produto mantém-na (não a aceita: 400). Pôr ou tirar → `product.image` na auditoria.
- **No browser:** o editor corta a 4:3 e reduz para 1280×960 num `<canvas>` (`createImageBitmap` com `imageOrientation: 'from-image'`) antes de enviar. `ProductImage` usa `srcset` com as três larguras e um `sizes` pelo sítio onde aparece; `alt=""` porque o nome está ao lado. A caixa não mostra fotos (`image="none"`).
- **Editor do catálogo** (`/admin/catalog?org=`, dono e gestor de menu): ordenar com botões "Subir/Descer" (`reorder` volta a numerar de 10 em 10 e grava só os que mudaram). Depois de "Criar produto", o MESMO diálogo passa a "Editar …" com a foto e os preços. Os botões repetidos levam o nome em `sr-only` ("Editar Clássico").
- **Imagens Docker** (build a partir da raiz: `docker build -f apps/api/Dockerfile .`): a da API serve também o worker e o seed (só muda o comando). `pnpm deploy --prod --legacy` junta a API com as dependências de produção; o `tsx` é dependência de PRODUÇÃO (corre o TypeScript, sem passo de build; o Node sozinho recusa `.ts` dentro de `node_modules`, onde o `contract` fica). O web usa `output: 'standalone'` com `outputFileTracingRoot` na raiz, e precisa do `tsconfig.base.json` no build. As duas correm como `node`, nunca root.
- **Compose com perfis:** `caddy` (perfil `dev`, encaminha para o PC) e `caddy-full` (perfil `full`, `API_UPSTREAM: api-1:3001 api-2:3001`, round robin com `health_uri /api/ready`). O site da porta 8080 é `:8080` (qualquer nome), para o web chegar à API por `caddy-full:8080`. O `seed` é um contentor que sai com 0: a `api-1` espera por ele (`service_completed_successfully`), senão o `up --wait` falha. O worker tem o healthcheck desligado (não tem HTTP).
- **`X-Comanda-Instance`** (`INSTANCE_ID`) em todas as respostas, também no SSE (o `SseHub` copia os cabeçalhos dos hooks antes do `writeHead`, que o hijack deixaria para trás). O e2e `instancias.spec.ts` abre ligações até ter uma em cada instância e exige o aviso nas duas; com uma só instância salta.
- **Rate limit:** o `@fastify/rate-limit` guarda os contadores no Redis (`rateLimitRedis`, `nameSpace: 'comanda-rl:'`, `skipOnError`: se o Redis falhar, deixa passar). O plugin aplica UM limite por pedido (marca o pedido): o segundo limite de criar pedidos, por organização, é um contador próprio (`platform/rate-limit.ts`, janela fixa, `INCR` + `PEXPIRE NX`). Por cliente: ecrã, pessoa ou IP (`ORDER_RATE_LIMIT_MAX`); por organização: `ORG_ORDER_RATE_LIMIT_MAX`. Nos testes, os limites sobem para 10000 no `buildTestApp`.
- **Testes com o Redis partilhado:** os contadores duram entre execuções. Semear numa app com contadores em memória e usar chaves únicas (um IP aleatório) no teste.
- **Versões do menu agendadas** (ADR 0005, nota): `POST /orgs/:oid/menu-versions { effectiveFrom? }`. Futura → `pending: true` (índice parcial `pending_by_time`), e o worker (`catalog.service.activateDue`, que usa `createModules` como a API) põe-na em vigor com `swapActiveVersion` (compare-and-swap) e `markActivated`; só quem ganha publica `menu.published` e audita `menu.activate` (ator: sistema). Uma publicação imediata mais recente ganha a uma agendada que o worker ainda não ativou. Cancelar só com `pending` (409 depois); repor publica uma cópia com `restoredFrom`.
- **Corpo opcional que o Fastify valida mesmo ausente:** `preValidation` com `request.body ??= {}` (o `undefined` não é um objeto, e dava 400).
- **Comparar e pré-visualizar:** `GET /orgs/:oid/menu-diff?from=active&to=draft` usa a função pura `diffSnapshots` (`catalog/diff.ts`; produtos por id, preços por tabela, do produto e de cada opção). `GET /orgs/:oid/menu-preview?store=&version=draft|<id>` devolve o `StoreMenu` sem `versionId`; uma loja de outra organização dá 404.
- **Datas agendadas no browser:** o `<input type="datetime-local">` é hora LOCAL; o `new Date(valor).toISOString()` converte-a para UTC antes de enviar, e a página mostra o fuso usado. O fuso e o `min` só se calculam depois de escolher "Agendar" (já no browser), para não haver diferença entre o servidor e o cliente.
- **Testes com relógio:** `vi.useFakeTimers({ toFake: ['Date'] })` + `vi.setSystemTime`: só o `Date` muda, os temporizadores do driver do MongoDB continuam reais.
- **Relatórios** (módulo `reporting`, sem coleções): os factos vêm do `orders` (`sales.mongo.ts`, um `$match` e um `$facet`; é dono da coleção) e as lojas do `tenancy` (`storesOf`). O dia é o `businessDate` (dia LOCAL de cada loja); a hora local é `$hour` com o fuso de cada loja (`$switch`); tempos com `$percentile` (MongoDB 7+). Só pedidos com `paidAt`; anulados fora dos produtos. Intervalo até 92 dias (422), zeros preenchidos no serviço.
- **`hint` nos relatórios:** o planeador escolhe pelos primeiros ~100 resultados, e escolhia `{ storeId, createdAt }` (lia todos os pedidos da loja). O código indica `STORE_REPORT_INDEX` / `ORG_REPORT_INDEX`, e o `pnpm explain` mede com o mesmo `hint`. Ao mudar uma consulta importante, correr o `pnpm explain` e ver o `docs/indexes.md`.
- **Gráficos:** barras estáticas (`aria-hidden`) com a MESMA informação numa tabela num `<details>` ("Ver os números"). CSV no browser (`lib/csv.ts`: `;`, vírgula decimal e BOM para o Excel em português); o BOM escreve-se `\uFEFF` (o carácter em si dá erro no lint).
- **E2E com vários campos parecidos:** `getByLabel('De')` apanha também outros rótulos com "De": usar `{ exact: true }` ou `getByRole('combobox', { name })`.
- **Service Worker** (`apps/web/public/sw.js`, à mão): registado só pelos layouts `(online)` e `(kiosk)`, com âmbito `/`; o que não está nas regras passa sem `respondWith`. Rede primeiro no menu público e nas páginas `/<org>/<loja>` e `/kiosk` (navegações); cache primeiro nas fotos (até 200) e no `/_next/static` (só em produção, `?static=1` no registo: em desenvolvimento partia o hot reload). Nada de pedidos, pagamentos, sessão nem SSE. `skipWaiting` + `clients.claim()`: um quiosque nunca fecha o separador. Mudar `VERSION` apaga as caches antigas.
- **Sem rede:** `useOnline()` (`navigator.onLine` com `useSyncExternalStore`; `true` no servidor) junta-se ao estado do SSE. O quiosque desliga os botões de pagar; se a página reabre sem rede, o `deviceMe` falha sem resposta → "indisponível" (só um 401 quer dizer "não emparelhado"). Um quiosque que JÁ sabe quem é não volta a perguntar quando a rede pisca: uma falha aí trocava-o pelo ecrã "indisponível" e perdia o carrinho (aconteceu no e2e com a suíte inteira). O menu online avisa e esconde o link do checkout; o checkout desliga o "Pagar".
- **Aviso "pronto"** (`lib/notifications.ts`): só na MUDANÇA para `ready` e com `document.visibilityState === 'hidden'`, por `registration.showNotification` (no Android `new Notification` dá erro), `tag` por pedido; `notificationclick` no `sw.js` foca ou abre `/o/<id>`. Sem Web Push (nota em `docs/plano.md`).
- **E2E de avisos:** o Chromium headless responde sempre `denied`: o teste simula `Notification.permission`, `showNotification` e `visibilityState` no `addInitScript`. O `setOffline` muda o `navigator.onLine` e o Service Worker passa a servir da cache.
- **`getByRole('alert')` no e2e:** o Next tem o seu `alert` (`__next-route-announcer__`, vazio). Filtrar sempre pelo texto (`.filter({ hasText })`).
- **Emails:** porta `Mailer` (`platform/mail`): `SmtpMailer` (nodemailer) com `SMTP_URL`, senão `MemoryMailer` (testes: `ctx.modules.mailer`, `next(to)` espera pelo email). Em desenvolvimento e no `full`, o **Mailpit** do Compose (SMTP :1025, página e API :8025): enviado a sério, mas preso lá. Um serviço real é só mudar `SMTP_URL`. Texto simples, sem HTML.
- **Recuperar a palavra-passe** (`identity/password-reset.ts`): `POST /auth/password-reset` responde SEMPRE 202 e não espera pela procura nem pelo envio (`void … .catch(log)`): nem a resposta nem o tempo revelam que emails existem. Token de 32 bytes, SHA-256 em `passwordResets` (TTL), 30 min, uso único (`findOneAndUpdate` com `usedAt` ausente e prazo no filtro), e um pedido novo apaga os anteriores. Desconhecido, usado ou expirado → o mesmo 410. Confirmar: scrypt FORA da transação; gastar o token, mudar o hash e apagar TODAS as sessões na mesma transação; depois do commit, `principal.revoked` por sessão e o email "foi alterada" (uma falha aí só vai para o log). Limite por IP e email, por hora (`PASSWORD_RESET_RATE_LIMIT_MAX`).
- **O link leva o token no fragmento** (`/reset-password#token=`), com o `PUBLIC_URL` da config e NUNCA o `Host` do pedido (host header injection). O fragmento não chega ao servidor (logs) nem ao `Referer`; a página lê-o e tira-o do endereço (`history.replaceState`), e tem `referrer: 'no-referrer'`. Sem auditoria: a auditoria é por organização, e isto é da pessoa (o aviso por email faz esse papel).
- **Contas de cliente:** um pedido online feito com sessão guarda `customerUserId` (do `Principal`, nunca do corpo; nunca sai pela API, `toOrder` tira-o). O dono vê-o pela conta noutro aparelho: `getForViewer` (REST e SSE, que o usa) aceita o cookie do pedido OU a pessoa do pedido. Os pedidos de convidado com o mesmo email NÃO passam para a conta (o email não é verificado).
- **`GET /me/orders`:** exceção ao contexto de inquilino, documentada: o dono destes dados é a pessoa, em todas as cadeias; o filtro é a conta da sessão. Cursor como a lista da loja; índice parcial `by_customer`. A loja e a cadeia de cada pedido vêm do `tenancy` por uma função (`storeCard`, em `createModules`).
- **"Repetir pedido" é no browser** (`lib/reorder.ts`, função pura): os mesmos itens contra o menu de HOJE, para o carrinho da loja (`addToCart`); o que saiu, esgotou ou mudou de opções fica de fora com uma frase. Nada de rota que crie o pedido sozinha: o cliente revê e paga.
- **Apagar a conta** (`DELETE /me`, `identity/delete-account.ts`): palavra-passe outra vez (errada → 403, não 401: quem pede está autenticado). Numa transação, uma operação de cada vez: `tenancy.leaveAll` (409 se for a ÚNICA dona de uma organização), `orders.forgetCustomer` (os pedidos ficam, sem conta, nome nem email), sessões, pedidos de recuperação e a pessoa. As funções dos outros módulos entram por `accountData` em `createModules` (sem imports em ciclo). Depois do commit, `principal.revoked` com `user:<id>` fecha todas as ligações.
- **RGPD no worker:** `anonymizeOldGuests` uma vez por hora: um `updateMany` idempotente (sem lock) sobre os pedidos SEM conta com mais de 90 dias, com o índice parcial `with_personal_data` (`customer.name > ''`) e `hint`. Um anonimizado sai do índice. Nos testes, recuar o `createdAt` pelo `collection` do driver (o Mongoose não o deixa mudar).
- **Suíte e2e várias vezes seguidas:** o limite do login (10/min por IP e email) fica no Redis e as contas de demonstração entram muitas vezes por execução: a segunda execução no mesmo minuto dá 429 ("Demasiadas tentativas"). Esperar um minuto, ou apagar as chaves `comanda-rl:*` do Redis de desenvolvimento.
- **E2E com emails:** lê-os na API do Mailpit (`MAILPIT_URL`, por omissão :8025) com `expect.poll`. Uma navegação que só muda o fragmento não recarrega a página: abrir o link outra vez numa página nova.
- **Lint:** a regra `consistent-type-assertions: never` proíbe o `as` em `apps/api/src` (o `as const` continua permitido), e o `no-restricted-imports` impõe as fronteiras dos módulos.

## Mapa do repositório

```
apps/api/            Fastify + TypeBox + Mongoose (dois processos: main.api.ts e main.worker.ts)
apps/web/            Next.js: online, quiosque, caixa, KDS, ecrã de estado, backoffice
packages/contract/   esquemas TypeBox partilhados (pedidos, respostas, eventos SSE) + tipos
packages/ui/         componentes partilhados, shadcn/ui gerado aqui, tokens do Tailwind 4
e2e/                 testes Playwright
infra/               docker-compose, Caddyfile, scripts de seed
docs/                plano, ADRs, referência (enunciados e labs)
```

## Regras que não se negoceiam

1. **O contrato é declarado uma vez**, em TypeBox, em `packages/contract`. Valida, serializa, gera o OpenAPI e dá os tipos ao frontend.
2. **Corpos fechados** (`additionalProperties: false`), e uma resposta declarada para **cada** estado, erros incluídos.
3. **Nenhum `as` em dados vindos do pedido.** Se for preciso, o esquema está errado.
4. **Rota → serviço → repositório.** As rotas nunca tocam na base de dados. Os repositórios são interfaces.
5. **Nenhum tipo do Mongoose fora do repositório.** `_id` passa a `id` na fronteira. Os ids são UUID em string.
6. **Contexto de inquilino obrigatório** em todos os métodos de repositório. O inquilino vem do `Principal`, nunca do corpo. Um recurso de outro inquilino dá **404**.
7. **As rotas pedem permissões** (`requirePermission('price:edit')`), nunca nomes de papéis.
8. **401** = quem és? **403** = não podes. **404 antes de 403.**
9. **Dinheiro em cêntimos inteiros.** Os preços são sempre calculados no servidor, a partir da versão do menu e da tabela de preços da loja.
10. **Transições de estado atómicas:** `findOneAndUpdate` com o estado de origem no filtro. Se perder, a resposta é 409.
11. **Eventos de tempo real só através do `EventBus`**, com o esquema do evento em `packages/contract`. Nunca se escreve diretamente numa ligação SSE.
12. **Segredos:** na base de dados só ficam hashes (scrypt para palavras-passe, SHA-256 para tokens). Cookies `httpOnly`. Em `localStorage` só o carrinho e o idioma.
13. **UI:** primeiro os elementos nativos (`<button>`, `<dialog>`, `<select>`, `<details>`), depois o shadcn/ui. Nunca uma `<div>` clicável, e nunca um componente feito à mão que prenda o foco, trate o teclado ou mantenha ARIA.
14. **Testes em cada mudança:** inject para a API, Playwright para os fluxos. Quando o contrato muda, regenera-se o `openapi.json`.

## Versões e armadilhas (verificadas nos labs, nov 2026)

- **TypeBox 1.x:** o pacote é `typebox` e **não** `@sinclair/typebox`. Usa-se `Type.Static<typeof X>`.
- **`@fastify/type-provider-typebox@6`:** o `withTypeProvider<TypeBoxTypeProvider>()` tem de ser **encadeado na criação** da instância. Os plugins são tipados com `FastifyPluginAsyncTypebox`.
- **Defaults dos esquemas:** usar o validador do Fastify, e não o `TypeBoxValidatorCompiler`.
- **`Type.Omit` sobre uma união** mantém só os campos comuns. Faz-se o Omit em cada ramo.
- **Fastify 5:** `setErrorHandler<FastifyError>`. Um 204 declara-se como `Type.Null()` e responde-se com `send(null)`.
- **Mongoose 9:**
  - `pre('save', async function () {})`, sem `next`;
  - `QueryFilter<T>`;
  - `{ returnDocument: 'after' }`;
  - `toObject<T>()`;
  - `discriminatorKey` explícito.
- **Hashing:** só `node:crypto` (scrypt e `timingSafeEqual`). Nada de bcrypt nem argon2.
- **Cookies:** `secure` só em produção. Atrás do Caddy, o site e a API estão na mesma origem, por isso não há CORS.

## Como trabalhar neste repositório

- Os dois alunos têm de explicar e alterar qualquer parte do código **sem IA** na discussão. Explica as decisões e as alternativas, não te limites a escrever o código.
- Antes de uma funcionalidade grande, apresenta um plano curto e espera pela aprovação.
- Se um pedido contrariar um ADR, pára e pergunta. Não alteres a arquitetura em silêncio.
- `docs/referencia/labs/` é **referência de padrões e armadilhas**. **Não** copies nomes, domínio nem estrutura do QuizLive: "um laboratório com os nomes mudados" é penalizado.
- Quando eu corrigir algo que fizeste mal, acrescenta a regra a este ficheiro.
- **No fim de cada iteração, a aplicação fica a correr** para eu a testar: `pnpm infra:up` e `pnpm dev` (API :3001, web :3000, Caddy em http://localhost:8080). Podes parar e reiniciar durante o trabalho, mas nunca terminar uma iteração com ela parada. Confirma que `http://localhost:8080/api/ready` responde antes de dizer que acabaste.
