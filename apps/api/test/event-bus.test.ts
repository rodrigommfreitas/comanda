import { describe, expect, it, vi } from 'vitest';
import { MemoryEventBus } from '../src/platform/eventbus/index.ts';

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
