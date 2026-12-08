import { createModules } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { OrderModel } from '../src/modules/orders/model.ts';
import { businessDate } from '../src/modules/orders/numbering.ts';
import type { PricedProduct } from '../src/modules/catalog/index.ts';
import { connectMongo, disconnectMongo } from '../src/platform/db/mongo.ts';
import { MemoryEventBus } from '../src/platform/eventbus/index.ts';

/**
 * Demo history for the reports: 30 days of collected orders in the two stores of the
 * "demo" organization, with the products and prices of the active menu.
 *
 *   pnpm seed:history     (after `pnpm seed`)
 *
 * - Realistic distribution: peaks at lunch (12–14 h) and dinner (19–21 h), more traffic
 *   at the weekend, the Airport with fewer orders and more kiosk.
 * - Pseudo-random with a fixed seed: run it twice and get the same numbers.
 * - Idempotent: a day that already has history ("H-…" numbers) is not repeated.
 * - Writes directly to the collection (it is a development tool, like the seed):
 *   these orders never went through payment or the kitchen.
 */
const DAYS = 30;
const VAT_RATE = 0.13;

const config = loadConfig();
await connectMongo(config.MONGO_URL);
const { tenancy, catalog } = createModules({ bus: new MemoryEventBus(), config });

const found = await tenancy.service.findPublicStore('demo', 'centro');
if (!found) {
  console.error('No "demo" organization: run `pnpm seed` first.');
  process.exit(1);
}
const orgCtx = { organizationId: found.organization.id };
const stores = await tenancy.service.storesOf(orgCtx);

/** Mulberry32: small, fast and deterministic (the same seed, the same sequence). */
function prng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The order hour (local): mostly at lunch and dinner. */
const HOUR_WEIGHTS = [0, 0, 0, 0, 0, 0, 0, 1, 2, 2, 3, 6, 12, 14, 8, 3, 3, 4, 6, 11, 12, 8, 3, 1];
const HOUR_TOTAL = HOUR_WEIGHTS.reduce((x, y) => x + y, 0);

function pickHour(random: () => number): number {
  let r = random() * HOUR_TOTAL;
  for (const [hour, weight] of HOUR_WEIGHTS.entries()) {
    r -= weight;
    if (r < 0) return hour;
  }
  return 12;
}

/** "This date and this LOCAL hour" → the instant (UTC), by the time zone offset on that day. */
function localInstant(day: string, hour: number, minute: number, timeZone: string): Date {
  const guess = new Date(
    `${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`,
  );
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(guess);
  const shownHour = Number(parts.find((p) => p.type === 'hour')?.value ?? hour);
  const offsetHours = ((((shownHour - hour) % 24) + 36) % 24) - 12;
  return new Date(guess.getTime() - offsetHours * 60 * 60 * 1000);
}

let inserted = 0;
for (const store of stores) {
  const menu = await catalog.service.pricedMenu(store.id);
  if (!menu) {
    console.warn(`  ${store.name}: no active menu, skipped.`);
    continue;
  }
  const products: PricedProduct[] = [...menu.products.values()].filter((p) => !p.soldOut);
  const random = prng(store.slug.length * 7919 + 17);
  const base = store.slug === 'aeroporto' ? 45 : 80;
  const kioskShare = store.slug === 'aeroporto' ? 0.6 : 0.4;

  for (let back = DAYS; back >= 1; back--) {
    const day = businessDate(new Date(Date.now() - back * 24 * 60 * 60 * 1000), store.timezone);
    const exists = await OrderModel.exists({ storeId: store.id, businessDate: day, number: /^H-/ });
    if (exists) continue;
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    const weekend = weekday === 0 || weekday === 6 ? 1.35 : 1;
    const count = Math.round(base * weekend * (0.8 + random() * 0.4));
    const docs = [];

    for (let n = 1; n <= count; n++) {
      const items = Array.from({ length: 1 + Math.floor(random() * 3) }, () => {
        const product = products[Math.floor(random() * products.length)] ?? products[0];
        if (!product) throw new Error('Menu without products');
        // Picks the first option of each required group (e.g. the size).
        const options = product.groups
          .filter((g) => g.minSelect > 0)
          .flatMap((g) => (g.options[0] ? [{ ...g.options[0], group: g.name }] : []));
        const quantity = random() < 0.15 ? 2 : 1;
        const unit = product.priceCents + options.reduce((s, o) => s + o.priceCents, 0);
        return {
          id: crypto.randomUUID(),
          productId: product.id,
          name: product.name,
          quantity,
          unitPriceCents: unit,
          options: options.map((o) => ({
            id: o.id,
            group: o.group,
            name: o.name,
            priceCents: o.priceCents,
          })),
          lineTotalCents: unit * quantity,
          productionMode: product.productionMode,
          ...(product.stationTypeId ? { stationTypeId: product.stationTypeId } : {}),
        };
      });
      const totalCents = items.reduce((s, i) => s + i.lineTotalCents, 0);
      const r = random();
      const channel = r < kioskShare ? 'kiosk' : r < kioskShare + 0.3 ? 'online' : 'pos';
      const paidAt = localInstant(day, pickHour(random), Math.floor(random() * 60), store.timezone);
      // The kitchen takes longer at peak hours; collection is quick.
      const prepSeconds = 180 + Math.floor(random() * 420);
      const readyAt = new Date(paidAt.getTime() + prepSeconds * 1000);
      const collectedAt = new Date(readyAt.getTime() + (20 + Math.floor(random() * 200)) * 1000);
      const fate = random();
      const cancelled = fate < 0.01;
      const refundedCents = cancelled ? totalCents : fate < 0.04 ? Math.round(totalCents * 0.3) : 0;
      docs.push({
        organizationId: orgCtx.organizationId,
        storeId: store.id,
        number: `H-${String(n).padStart(3, '0')}`,
        businessDate: day,
        status: cancelled ? 'cancelled' : 'collected',
        channel,
        fulfillment: random() < 0.6 ? 'take_away' : 'eat_in',
        items,
        currency: menu.currency,
        totalCents,
        vatCents: Math.round((totalCents * VAT_RATE) / (1 + VAT_RATE)),
        menuVersionId: menu.versionId,
        customer: { name: channel === 'online' ? 'Cliente' : '' },
        accessTokenHash: 'historico',
        idempotencyKey: `historico-${store.id}-${day}-${n}`,
        requestHash: 'historico',
        expiresAt: paidAt,
        createdAt: paidAt,
        paidAt,
        ...(cancelled
          ? { cancelledAt: readyAt, cancelReason: 'Histórico de demonstração' }
          : { readyAt, collectedAt }),
        refundedCents,
        timeline: [{ status: 'paid', at: paidAt }],
      });
    }
    await OrderModel.insertMany(docs, { timestamps: false });
    inserted += docs.length;
  }
  console.log(`  ${store.name}: history up to yesterday.`);
}

console.log(`Demo history: ${inserted} new orders.`);
await disconnectMongo();
