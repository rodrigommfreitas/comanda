import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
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
