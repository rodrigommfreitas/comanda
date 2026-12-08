import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { loadConfig } from '../src/config.ts';
import { AuditModel } from '../src/modules/audit/model.ts';
import { MenuVersionModel, ProductModel } from '../src/modules/catalog/model.ts';
import { OrderModel, QUEUE_INDEX } from '../src/modules/orders/model.ts';
import {
  MongoSalesRepository,
  ORG_REPORT_INDEX,
  STORE_REPORT_INDEX,
} from '../src/modules/orders/sales.mongo.ts';
import { StreamEventModel } from '../src/modules/realtime/model.ts';
import { connectMongo, disconnectMongo, ensureIndexes } from '../src/platform/db/mongo.ts';

/**
 * `pnpm explain`: the most important queries, with and without their index, and the result
 * in docs/indexes.md. In a SEPARATE database (`comanda-explain`), deleted at the end:
 * it creates a realistic volume, runs each query twice — forcing a full collection read
 * (`hint: { $natural: 1 }`) and with the index MongoDB picks — and writes what
 * `explain('executionStats')` says. The numbers come from here, not by hand.
 */
const ORDERS = 50_000;
const EVENTS = 50_000;
const AUDIT = 30_000;
const DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

const config = loadConfig();
const url = new URL(config.MONGO_URL);
url.pathname = '/comanda-explain';
await connectMongo(url.toString());
await mongoose.connection.dropDatabase();
await ensureIndexes();

// ------------------------------------------------------------------ dados

/** 3 organizations with 5, 3 and 2 stores: the one queried is the first store of the largest. */
const orgs = [5, 3, 2].map((count) => ({
  id: randomUUID(),
  stores: Array.from({ length: count }, () => randomUUID()),
}));
const allStores = orgs.flatMap((o) => o.stores.map((s) => ({ org: o.id, store: s })));
const target = { org: orgs[0]?.id ?? '', store: orgs[0]?.stores[0] ?? '' };
const now = Date.now();
/** The account with orders in several stores and organizations ("My orders"). */
const CUSTOMER = randomUUID();
const today = new Date(now).toISOString().slice(0, 10);
const dayOf = (back: number) => new Date(now - back * DAY_MS).toISOString().slice(0, 10);

async function insertInBatches(collection: mongoose.Collection, docs: object[]) {
  for (let i = 0; i < docs.length; i += 5000) {
    await collection.insertMany(docs.slice(i, i + 5000), { ordered: false });
  }
}

const idempotencyKeys: string[] = [];
const orders = Array.from({ length: ORDERS }, (_, i) => {
  const { org, store } = allStores[i % allStores.length] ?? { org: '', store: '' };
  const back = Math.floor((i / ORDERS) * DAYS);
  const createdAt = new Date(now - back * DAY_MS - (i % 600) * 60_000);
  // Almost all collected; in the last hours, some in the kitchen and some unpaid.
  const recent = back === 0 && i % 7 === 0;
  const status = recent
    ? i % 2
      ? 'paid'
      : 'preparing'
    : i % 97 === 0
      ? 'awaiting_payment'
      : 'collected';
  const key = randomUUID();
  if (store === target.store) idempotencyKeys.push(key);
  return {
    _id: randomUUID(),
    organizationId: org,
    storeId: store,
    number: `A-${i}`,
    businessDate: dayOf(back),
    status,
    channel: ['online', 'kiosk', 'pos'][i % 3],
    items: [
      {
        id: randomUUID(),
        productId: randomUUID(),
        name: 'Burger',
        quantity: 1,
        lineTotalCents: 650,
      },
    ],
    totalCents: 650 + (i % 5) * 100,
    refundedCents: 0,
    idempotencyKey: key,
    createdAt,
    // Online: name and email (personal data); one in 25 placed with the target account.
    customer: i % 3 === 0 ? { name: 'Cliente', email: 'cliente@exemplo.pt' } : { name: '' },
    ...(i % 25 === 0 ? { customerUserId: CUSTOMER } : {}),
    ...(status === 'awaiting_payment'
      ? { expiresAt: new Date(createdAt.getTime() + 15 * 60_000) }
      : { paidAt: createdAt, readyAt: new Date(createdAt.getTime() + 300_000) }),
    tickets: [{ stationTypeId: 'grelhador', status: 'queued' }],
  };
});
await insertInBatches(OrderModel.collection, orders);

const seqByStore = new Map<string, number>();
await insertInBatches(
  StreamEventModel.collection,
  Array.from({ length: EVENTS }, (_, i) => {
    const { store } = allStores[i % allStores.length] ?? { store: '' };
    const seq = (seqByStore.get(store) ?? 0) + 1;
    seqByStore.set(store, seq);
    return {
      storeId: store,
      seq,
      channel: i % 2 ? 'kitchen' : 'board',
      type: 'order.changed',
      payload: {},
      createdAt: new Date(),
    };
  }),
);

await insertInBatches(
  AuditModel.collection,
  Array.from({ length: AUDIT }, (_, i) => ({
    _id: randomUUID(),
    organizationId: orgs[i % orgs.length]?.id,
    at: new Date(now - i * 60_000),
    action: 'price.update',
    actor: { kind: 'user', id: randomUUID() },
    target: { type: 'product', id: randomUUID() },
    requestId: randomUUID(),
  })),
);

await insertInBatches(
  MenuVersionModel.collection,
  orgs.flatMap((o) =>
    Array.from({ length: 200 }, (_, i) => ({
      _id: randomUUID(),
      organizationId: o.id,
      publishedBy: randomUUID(),
      effectiveFrom: new Date(now - i * DAY_MS + (i < 2 ? 2 * DAY_MS : 0)),
      createdAt: new Date(now - i * DAY_MS),
      pending: i < 2,
      productCount: 300,
      snapshot: {},
    })),
  ),
);

await insertInBatches(
  ProductModel.collection,
  orgs.flatMap((o) =>
    Array.from({ length: 300 }, (_, i) => ({
      _id: randomUUID(),
      organizationId: o.id,
      categoryId: `c${i % 8}`,
      name: `Produto ${i}`,
      sortOrder: i,
      archived: false,
    })),
  ),
);

// ------------------------------------------------------------------ medir

interface Stats {
  stage: string;
  index: string;
  sort: boolean;
  returned: number;
  docs: number;
  keys: number;
  ms: number;
}

/**
 * What matters from explain, in both formats (classic engine and SBE; find and aggregate).
 * The stages and the index come ONLY from the winning plan (`winningPlan`): `rejectedPlans`
 * also have stages, and confused the reading.
 */
function summarize(explain: unknown): Stats {
  const find = (node: unknown, key: string): Record<string, unknown> | undefined => {
    if (Array.isArray(node)) {
      for (const item of node) {
        const found = find(item, key);
        if (found) return found;
      }
      return undefined;
    }
    if (typeof node !== 'object' || node === null) return undefined;
    const record = node as Record<string, unknown>;
    const value = record[key];
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    for (const child of Object.values(record)) {
      const found = find(child, key);
      if (found) return found;
    }
    return undefined;
  };
  const stages = new Set<string>();
  const indexes = new Set<string>();
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (typeof node !== 'object' || node === null) return;
    const record = node as Record<string, unknown>;
    if (typeof record.stage === 'string') stages.add(record.stage);
    if (typeof record.indexName === 'string') indexes.add(record.indexName);
    Object.values(record).forEach(walk);
  };
  walk(find(explain, 'winningPlan'));
  const stats = find(explain, 'executionStats');
  const number = (key: string) => Number(stats?.[key] ?? 0);
  return {
    stage: stages.has('IXSCAN')
      ? 'IXSCAN'
      : stages.has('COLLSCAN')
        ? 'COLLSCAN'
        : [...stages].join('+'),
    index: [...indexes].join(', ') || '—',
    sort: stages.has('SORT'),
    returned: number('nReturned'),
    docs: number('totalDocsExamined'),
    keys: number('totalKeysExamined'),
    ms: number('executionTimeMillis'),
  };
}

const NATURAL = { $natural: 1 } as const;

interface Case {
  index: string;
  serves: string;
  why: string;
  run: (hint?: typeof NATURAL) => Promise<unknown>;
}

const since = new Date(now - 12 * 60 * 60 * 1000);
// The real GDPR deadline: with 60 days of data there is nothing to anonymize (the hourly
// case), and what matters is how much it costs to find that out.
const guestCutoff = new Date(now - 90 * DAY_MS);
const cases: Case[] = [
  {
    index: 'orders `{ storeId, status, paidAt }`',
    serves: 'Filas da cozinha, da montagem e do ecrã de estado (últimas 12 h)',
    why: 'Igualdade (loja), igualdade (`$in` de estados) e intervalo/ordenação (`paidAt`): a regra ESR. A ordenação sai do índice, sem SORT em memória.',
    run: (hint) => {
      const q = OrderModel.find({
        storeId: target.store,
        organizationId: target.org,
        status: { $in: ['paid', 'preparing'] },
        paidAt: { $gte: since },
      })
        .sort({ paidAt: 1 })
        .limit(200);
      return (hint ? q.hint(hint) : q).explain('executionStats');
    },
  },
  {
    index: 'orders `{ storeId, status, paidAt }` (o mesmo)',
    serves: 'Vista de volume de uma posição de stock pronto (última hora)',
    why: 'A mesma regra ESR, com a janela de 60 minutos em `paidAt`: só os pedidos pagos da última hora são lidos, e o `$unwind`/`$group` corre sobre esses. Sem índice novo. O código indica-o com `hint` (`QUEUE_INDEX`), porque o planeador podia escolher outro índice que começa pela loja.',
    run: (hint) =>
      OrderModel.aggregate([
        {
          $match: {
            storeId: target.store,
            organizationId: target.org,
            status: { $in: ['paid', 'preparing', 'ready', 'collected'] },
            paidAt: { $gte: new Date(now - 60 * 60 * 1000) },
            'items.stationTypeId': 'fritadeira',
          },
        },
        { $unwind: '$items' },
        { $group: { _id: '$items.productId', n: { $sum: '$items.quantity' } } },
      ])
        .option({ hint: hint ?? QUEUE_INDEX })
        .explain('executionStats'),
  },
  {
    index: 'orders `{ storeId, createdAt: -1, _id: -1 }`',
    serves: 'Lista de pedidos da loja, paginada por cursor',
    why: 'A ordenação `{ createdAt: -1, _id: -1 }` é a do índice: a primeira página lê só `limit + 1` entradas, e as seguintes começam onde a anterior acabou (sem `skip`).',
    run: (hint) => {
      const q = OrderModel.find({ storeId: target.store, organizationId: target.org })
        .sort({ createdAt: -1, _id: -1 })
        .limit(21);
      return (hint ? q.hint(hint) : q).explain('executionStats');
    },
  },
  {
    index: 'orders `{ customerUserId, createdAt: -1, _id: -1 }` parcial (`by_customer`)',
    serves: '"Os meus pedidos" de uma conta, em todas as cadeias, por cursor',
    why: 'Parcial: só os pedidos feitos com conta entram no índice. A ordenação é a do índice, como na lista da loja: a página lê só `limit + 1`, e a conta pode ter pedidos em várias organizações (o índice não começa por inquilino, porque o dono destes dados é a pessoa).',
    run: (hint) => {
      const q = OrderModel.find({ customerUserId: CUSTOMER })
        .sort({ createdAt: -1, _id: -1 })
        .limit(21);
      return (hint ? q.hint(hint) : q).explain('executionStats');
    },
  },
  {
    index: 'orders `{ createdAt }` parcial (`with_personal_data`)',
    serves: 'Worker (RGPD): os convidados com mais de 90 dias, para anonimizar',
    why: 'Parcial: só os pedidos com um nome entram no índice, e um pedido anonimizado (nome vazio) sai dele. A tarefa corre de hora a hora e quase sempre não encontra nada: com o índice, descobri-lo custa zero leituras. O código indica-o com `hint`.',
    run: (hint) => {
      const q = OrderModel.find({
        'customer.name': { $gt: '' },
        createdAt: { $lt: guestCutoff },
        customerUserId: { $exists: false },
      });
      return q.hint(hint ?? 'with_personal_data').explain('executionStats');
    },
  },
  {
    index: 'orders `{ status, expiresAt }` parcial (só `awaiting_payment`)',
    serves: 'Worker: o próximo pedido por pagar cujo prazo passou',
    why: 'Parcial: só os pedidos por pagar entram no índice, por isso fica minúsculo mesmo com milhões de pedidos levantados.',
    run: (hint) => {
      const q = OrderModel.find({
        status: 'awaiting_payment',
        expiresAt: { $lte: new Date(now) },
      }).limit(1);
      return (hint ? q.hint(hint) : q).explain('executionStats');
    },
  },
  {
    index: 'orders `{ storeId, idempotencyKey }` único',
    serves: 'Pedido repetido com a mesma `Idempotency-Key`',
    why: 'Único: além de encontrar o pedido, garante que dois pedidos iguais em paralelo não criam dois (um recebe erro de chave duplicada).',
    run: (hint) => {
      const q = OrderModel.find({ storeId: target.store, idempotencyKey: idempotencyKeys[0] });
      return (hint ? q.hint(hint) : q).explain('executionStats');
    },
  },
  {
    index: 'orders `{ storeId, businessDate, number }` único',
    serves: 'Relatório da loja (30 dias) — e o número do dia sem duplicados',
    why: 'O índice do número do dia já começa por loja e dia de negócio: serve o `$match` do relatório sem um índice novo. O código indica-o com `hint`: sem ele, o planeador escolhia `{ storeId, createdAt }` (dá os primeiros resultados mais depressa) e lia TODOS os pedidos da loja, e não só os do intervalo.',
    run: (hint) =>
      OrderModel.aggregate([
        {
          $match: {
            storeId: target.store,
            organizationId: target.org,
            businessDate: { $gte: dayOf(29), $lte: today },
            paidAt: { $exists: true },
          },
        },
        { $group: { _id: null, n: { $sum: 1 } } },
      ])
        .option({ hint: hint ?? STORE_REPORT_INDEX })
        .explain('executionStats'),
  },
  {
    index: 'orders `{ organizationId, businessDate }`',
    serves: 'Relatório da cadeia (todas as lojas, 30 dias)',
    why: 'Novo na fatia dos relatórios. O plano tinha `{ organizationId, paidAt }`, mas o relatório filtra pelo dia de negócio (o dia LOCAL de cada loja).',
    run: (hint) =>
      OrderModel.aggregate([
        {
          $match: {
            organizationId: target.org,
            businessDate: { $gte: dayOf(29), $lte: today },
            paidAt: { $exists: true },
          },
        },
        { $group: { _id: null, n: { $sum: 1 } } },
      ])
        .option({ hint: hint ?? ORG_REPORT_INDEX })
        .explain('executionStats'),
  },
  {
    index: 'events `{ storeId, seq }` único (+ TTL de 24 h em `createdAt`)',
    serves: 'Retoma do SSE com `Last-Event-ID`',
    why: 'Os eventos de uma loja depois de um número, já pela ordem: igualdade e intervalo. O canal filtra-se nos poucos que sobram.',
    run: (hint) => {
      const last = seqByStore.get(target.store) ?? 0;
      const q = StreamEventModel.find({
        storeId: target.store,
        seq: { $gt: last - 50 },
        channel: { $in: ['kitchen', 'board'] },
      })
        .sort({ seq: 1 })
        .limit(501);
      return (hint ? q.hint(hint) : q).explain('executionStats');
    },
  },
  {
    index: 'auditLog `{ organizationId, at: -1, _id: -1 }`',
    serves: 'Auditoria da organização, paginada por cursor',
    why: 'Como a lista de pedidos: a ordenação é a do índice e a página lê só `limit + 1`.',
    run: (hint) => {
      const q = AuditModel.find({ organizationId: target.org }).sort({ at: -1, _id: -1 }).limit(51);
      return (hint ? q.hint(hint) : q).explain('executionStats');
    },
  },
  {
    index: 'menuVersions `{ organizationId, effectiveFrom: -1 }`',
    serves: 'Histórico de versões do menu',
    why: 'As versões de uma organização, da mais recente. O desempate por `createdAt` (duas com a mesma data) obriga a um SORT, mas só sobre as versões dessa organização.',
    run: (hint) => {
      const q = MenuVersionModel.find({ organizationId: target.org }, { snapshot: 0 })
        .sort({ effectiveFrom: -1, createdAt: -1 })
        .limit(50);
      return (hint ? q.hint(hint) : q).explain('executionStats');
    },
  },
  {
    index: 'menuVersions `{ effectiveFrom }` parcial (só `pending: true`)',
    serves: 'Worker: a próxima versão agendada cuja hora chegou',
    why: 'Parcial, como o dos pedidos por pagar: só as versões à espera entram no índice.',
    run: (hint) => {
      const q = MenuVersionModel.find({
        pending: true,
        effectiveFrom: { $lte: new Date(now + 3 * DAY_MS) },
      })
        .sort({ effectiveFrom: 1 })
        .limit(1);
      return (hint ? q.hint(hint) : q).explain('executionStats');
    },
  },
  {
    index: 'products `{ organizationId, categoryId, sortOrder }`',
    serves: 'Editor do catálogo (o rascunho de uma organização)',
    why: 'Filtra a organização pelo índice; o desempate pelo nome obriga a um SORT, mas só sobre os produtos dessa organização (centenas).',
    run: (hint) => {
      const q = ProductModel.find({ organizationId: target.org, archived: false }).sort({
        categoryId: 1,
        sortOrder: 1,
        name: 1,
      });
      return (hint ? q.hint(hint) : q).explain('executionStats');
    },
  },
];

const rows: { c: Case; before: Stats; after: Stats }[] = [];
for (const c of cases) {
  const before = summarize(await c.run(NATURAL));
  const after = summarize(await c.run());
  rows.push({ c, before, after });
  console.log(`${c.index}: ${before.docs} → ${after.docs} documentos examinados`);
}

// The whole chain report (the $facet with every block), with the index: average time.
const sales = new MongoSalesRepository();
const timezones = new Map(allStores.map((s) => [s.store, 'Europe/Lisbon']));
const runs = 5;
const started = performance.now();
for (let i = 0; i < runs; i++) {
  await sales.facts({ organizationId: target.org }, { from: dayOf(29), to: today, timezones });
}
const reportMs = Math.round((performance.now() - started) / runs);
const reportOrders = await OrderModel.countDocuments({
  organizationId: target.org,
  businessDate: { $gte: dayOf(29), $lte: today },
});

await mongoose.connection.dropDatabase();
await disconnectMongo();

// ------------------------------------------------------------------ escrever

const fmt = (n: number) => n.toLocaleString('pt-PT');
const lines = [
  '# Índices',
  '',
  '> Gerado por `pnpm explain` (`apps/api/scripts/explain.ts`). Não editar à mão: correr outra vez.',
  '',
  `Volume: ${fmt(ORDERS)} pedidos em ${allStores.length} lojas de ${orgs.length} organizações (${DAYS} dias), ${fmt(EVENTS)} eventos SSE, ${fmt(AUDIT)} registos de auditoria, ${orgs.length * 200} versões do menu e ${orgs.length * 300} produtos. Cada consulta é a do código, sobre a loja (ou organização) com mais dados, corrida duas vezes:`,
  '',
  '- **Antes:** `hint: { $natural: 1 }` obriga o MongoDB a ler a coleção inteira (o que aconteceria sem o índice).',
  '- **Depois:** o plano que o MongoDB escolhe, com o índice.',
  '',
  'Os índices estão declarados nos esquemas Mongoose (`model.ts` de cada módulo) e são criados no arranque (`ensureIndexes()`). Todos os das consultas de um inquilino começam por `organizationId` ou `storeId`: prontos para *sharding* por organização.',
  '',
  '| Índice | Serve | Antes: docs examinados | Depois: docs / chaves examinadas | Devolvidos | Plano depois | Tempo antes → depois |',
  '| --- | --- | ---: | ---: | ---: | --- | ---: |',
  ...rows.map(
    ({ c, before, after }) =>
      `| ${c.index} | ${c.serves} | ${fmt(before.docs)} (${before.stage}) | ${fmt(after.docs)} / ${fmt(after.keys)} | ${fmt(after.returned)} | ${after.stage}${after.sort ? ' + SORT' : ''} | ${before.ms} → ${after.ms} ms |`,
  ),
  '',
  '## Porquê cada um',
  '',
  ...rows.flatMap(({ c, after }) => [
    `- **${c.index}** (índice usado: \`${after.index}\`). ${c.why}`,
  ]),
  '',
  '## O relatório da cadeia inteiro',
  '',
  `O \`$facet\` completo (totais, lojas, canais, horas locais, dias, 10 produtos e percentis dos tempos) sobre ${fmt(reportOrders)} pedidos de 30 dias de uma organização demorou, em média, **${reportMs} ms** (${runs} execuções). Com intervalos até 92 dias, chega fazer a agregação no momento.`,
  '',
  'Se o volume crescer muito (milhões de pedidos por mês numa cadeia), o passo seguinte é o do plano: o worker guarda um resumo por loja e por dia, e o relatório soma os resumos mais o dia de hoje. O custo é uma coleção e uma tarefa a mais, e decidir quando um dia "fecha" (um reembolso tardio muda um dia passado).',
  '',
];
const target_ = fileURLToPath(new URL('../../../docs/indexes.md', import.meta.url));
writeFileSync(target_, lines.join('\n'));
console.log(`Wrote ${target_} (chain report: ${reportMs} ms)`);
