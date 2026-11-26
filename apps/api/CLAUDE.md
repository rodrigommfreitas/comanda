# apps/api: backend

Monólito modular em Fastify 5 + TypeBox + Mongoose 9. Do mesmo código saem dois processos:

- `src/main.api.ts`: HTTP e SSE, sem estado, em várias instâncias;
- `src/main.worker.ts`: tarefas periódicas (expirar pedidos, pôr em vigor as versões do menu agendadas, resumos diários, novas tentativas de webhooks; as imagens convertem-se no próprio pedido de envio). Sem _locks_: cada tarefa é segura com várias cópias por construção (ex.: `expireOneDue` é um `findOneAndUpdate` com o estado de origem no filtro, e só quem ganha publica). Um _lock_ no Redis fica para a primeira tarefa que não seja idempotente (ex.: resumos diários).

Ver `docs/adr/0003-monolito-modular.md`.

## Estrutura

```
src/
  main.api.ts, main.worker.ts
  app.ts                  buildApp(deps): monta plugins e módulos (usado pelos testes)
  config.ts               variáveis de ambiente validadas por TypeBox no arranque
  platform/
    identity/             Principal, as três portas (sessão, dispositivo, pedido), guardas
    tenancy-context.ts    TenantContext { organizationId, storeId? }
    permissions.ts        Permission, GRANTS por papel e âmbito, can()
    errors.ts             construtores de ApiError, error handler único
    eventbus/             interface EventBus + memory + redis
    db/                   ligação Mongoose, helpers de transação
  modules/
    <módulo>/
      index.ts            API PÚBLICA do módulo: é a única coisa que outros módulos podem importar
      routes.ts           plugin Fastify (FastifyPluginAsyncTypebox), só transporte
      service.ts          regras de negócio
      repository.ts       interface (todos os métodos recebem TenantContext)
      repository.mongo.ts implementação; conversão _id/Date ↔ contrato aqui
      model.ts            esquema e modelo Mongoose (privado ao módulo)
      jobs.ts             tarefas do worker, se houver
test/
  helpers/                buildTestApp, seedTwoOrgs, loginAs, pairDevice
```

Módulos: `identity`, `tenancy`, `devices`, `catalog`, `availability`, `orders`, `payments`, `realtime`, `reporting`, `audit`.

## Regras deste pacote

- **Fronteiras:** um módulo só importa `modules/<outro>/index.ts`, nunca ficheiros interiores. As coleções de um módulo só são lidas por ele. Uma regra de lint garante isto.
- **Inquilino:** todos os métodos de repositório recebem `TenantContext` como primeiro argumento e acrescentam o filtro sozinhos. Não existe `findById(id)` sem contexto.
- **Esquemas Mongoose vs TypeBox:** o TypeBox guarda a fronteira da rede e o Mongoose a fronteira do armazenamento. Não copies todas as regras do TypeBox para o Mongoose. `passwordHash` existe só no Mongoose.
- **Leituras com `.lean()`** e projeções. Nada de `.filter()` ou `.slice()` em memória sobre resultados da base de dados.
- **Índices declarados no esquema** e justificados em `docs/indexes.md` com `explain` (`totalDocsExamined` antes e depois).
- **Transações** só onde vários documentos têm de mudar juntos (confirmar um pagamento, publicar uma versão, remover um membro).
- **Erros:** um só `setErrorHandler`. Validação → 400 com `details`; regras de negócio → 422; conflitos → 409; 500 genérico, com o detalhe só no log. O `requestId` vai sempre no `ApiError`.
- **Auditoria:** ações sensíveis (preços, publicar menu, anular, reembolsar, equipa, dispositivos) chamam `audit.record()` dentro da mesma transação quando existe uma.
- **SSE:** os módulos publicam no `EventBus`. Só o módulo `realtime` conhece as ligações. Cada canal é autorizado ao abrir, e `principal.revoked` fecha as ligações.
- **Pagamentos:** o browser nunca marca um pedido como pago. Só o webhook (com a assinatura verificada sobre o corpo em bruto) ou um registo na caixa com `payment:record`.

## Testes

- `app.inject()` com MongoDB real (Testcontainers ou `mongodb-memory-server` em replica set).
- Cada rota nova acrescenta casos: sucesso, 400, 401, 403, 404 e isolamento entre inquilinos (o teste de isolamento é gerado a partir da lista de rotas registadas; uma rota nova sem entrada nesse teste faz falhar a suíte).
- Concorrência: dois pedidos em paralelo sobre a mesma transição → exatamente um 200 e um 409.
- Worker: relógio simulado. Duas cópias do worker não executam a mesma tarefa duas vezes.
