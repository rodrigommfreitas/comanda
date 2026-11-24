import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { Redis } from 'ioredis';
import { MemoryEventBus, RedisEventBus } from '../src/platform/eventbus/index.ts';

describe('MemoryEventBus', () => {
  it('entrega só aos subscritores do canal', async () => {
    const bus = new MemoryEventBus();
    const a = vi.fn();
    const b = vi.fn();
    bus.subscribe('board:s1', a);
    bus.subscribe('board:s2', b);
    await bus.publish('board:s1', { type: 'order.ready', payload: { number: 'A-001' } });
    await vi.waitFor(() => expect(a).toHaveBeenCalledOnce());
    expect(b).not.toHaveBeenCalled();
  });

  it('cancelar a subscrição deixa de entregar', async () => {
    const bus = new MemoryEventBus();
    const handler = vi.fn();
    const unsubscribe = bus.subscribe('pos:s1', handler);
    unsubscribe();
    await bus.publish('pos:s1', { type: 'order.paid', payload: {} });
    await new Promise((r) => setTimeout(r, 0));
    expect(handler).not.toHaveBeenCalled();
  });
});

/**
 * O bus entre processos precisa de um Redis real (`pnpm infra:up` localmente; um serviço
 * na CI). Dois objetos `RedisEventBus` fazem de dois processos: o worker e a API.
 */
const REDIS_URL = process.env.REDIS_URL;

describe.skipIf(!REDIS_URL)('RedisEventBus', () => {
  it('um evento publicado por um processo chega a outro', async () => {
    const url = REDIS_URL ?? '';
    const worker = new RedisEventBus(url);
    const api = new RedisEventBus(url);
    const channel = `pos:${randomUUID()}`;
    const handler = vi.fn();
    try {
      api.subscribe(channel, handler);
      await api.ready();
      await worker.publish(channel, { type: 'order.changed', payload: { orderId: 'x' } });
      await vi.waitFor(() =>
        expect(handler).toHaveBeenCalledWith({
          type: 'order.changed',
          payload: { orderId: 'x' },
        }),
      );
    } finally {
      await Promise.all([worker.close(), api.close()]);
    }
  });

  it('subscrito ANTES de a ligação estar pronta, e de novo depois de ela cair', async () => {
    const url = REDIS_URL ?? '';
    // Subscrever logo a seguir a criar: é o que o SseHub faz com `principals` no arranque.
    const api = new RedisEventBus(url);
    const channel = `principals-${randomUUID()}`;
    const handler = vi.fn();
    api.subscribe(channel, handler);
    const worker = new RedisEventBus(url);
    const admin = new Redis(url);
    const event = { type: 'principal.revoked', payload: { key: 'device:x' } };
    try {
      await api.ready();
      await worker.publish(channel, event);
      await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(1));

      // A ligação de subscrição cai (rede, reinício do Redis): o ioredis religa sozinho, e
      // no `ready` o bus volta a subscrever. Publica-se até chegar (a religação demora).
      await admin.client('KILL', 'TYPE', 'pubsub');
      await vi.waitFor(
        async () => {
          await worker.publish(channel, event);
          expect(handler.mock.calls.length).toBeGreaterThan(1);
        },
        { timeout: 5000, interval: 200 },
      );
    } finally {
      await Promise.all([worker.close(), api.close(), admin.quit()]);
    }
  });

  it('depois do último cancelamento, o canal deixa de entregar', async () => {
    const bus = new RedisEventBus(REDIS_URL ?? '');
    const channel = `pos:${randomUUID()}`;
    const handler = vi.fn();
    try {
      const unsubscribe = bus.subscribe(channel, handler);
      await bus.ready();
      unsubscribe();
      await bus.ready();
      await bus.publish(channel, { type: 'order.changed', payload: {} });
      await bus.ready();
      expect(handler).not.toHaveBeenCalled();
    } finally {
      await bus.close();
    }
  });
});
