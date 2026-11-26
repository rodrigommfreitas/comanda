'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { Type } from 'typebox';
import { Value } from 'typebox/value';

/**
 * O carrinho vive no `localStorage`, um por loja, para sobreviver a um recarregar
 * (regra 12: no localStorage só o carrinho e o idioma). Guarda os preços SÓ para
 * mostrar: o servidor recalcula tudo, e se o total mudar responde 409.
 */
const CartLine = Type.Object({
  key: Type.String(),
  productId: Type.String(),
  name: Type.String(),
  optionIds: Type.Array(Type.String()),
  optionNames: Type.Array(Type.String()),
  quantity: Type.Integer({ minimum: 1, maximum: 20 }),
  unitCents: Type.Integer({ minimum: 0 }),
  notes: Type.Optional(Type.String({ maxLength: 140 })),
});
const Cart = Type.Array(CartLine, { maxItems: 50 });
export type CartLine = Type.Static<typeof CartLine>;

const EVENT = 'comanda-cart';
const EMPTY: CartLine[] = [];
const storageKey = (storeId: string) => `comanda:cart:${storeId}`;

// useSyncExternalStore exige o MESMO objeto enquanto nada muda: guarda-se por texto.
const cache = new Map<string, { raw: string | null; value: CartLine[] }>();

function read(storeId: string): CartLine[] {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(storageKey(storeId));
  } catch {
    return EMPTY; // localStorage bloqueado (modo privado, definições do browser)
  }
  const cached = cache.get(storeId);
  if (cached && cached.raw === raw) return cached.value;
  let value = EMPTY;
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      // O localStorage é input como outro qualquer: valida-se antes de usar.
      if (Value.Check(Cart, parsed)) value = parsed;
    } catch {
      value = EMPTY;
    }
  }
  cache.set(storeId, { raw, value });
  return value;
}

function write(storeId: string, lines: CartLine[]): void {
  try {
    if (lines.length === 0) window.localStorage.removeItem(storageKey(storeId));
    else window.localStorage.setItem(storageKey(storeId), JSON.stringify(lines));
  } catch {
    // Sem armazenamento o carrinho só vive nesta página; não é motivo para falhar.
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void): () => void {
  // `storage` avisa das mudanças feitas noutros separadores; o evento próprio, deste.
  window.addEventListener('storage', onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

/** Junta linhas ao carrinho de uma loja sem estar no seu menu (ex.: "repetir pedido"). */
export function addToCart(storeId: string, lines: Omit<CartLine, 'key'>[]): void {
  write(storeId, [
    ...read(storeId),
    ...lines.map((line) => ({ ...line, key: crypto.randomUUID() })),
  ]);
}

export function useCart(storeId: string) {
  const lines = useSyncExternalStore(
    subscribe,
    () => read(storeId),
    () => EMPTY, // no servidor não há localStorage
  );

  const add = useCallback(
    (line: Omit<CartLine, 'key'>) =>
      write(storeId, [...read(storeId), { ...line, key: crypto.randomUUID() }]),
    [storeId],
  );
  const setQuantity = useCallback(
    (key: string, quantity: number) =>
      write(
        storeId,
        read(storeId).map((l) => (l.key === key ? { ...l, quantity } : l)),
      ),
    [storeId],
  );
  const remove = useCallback(
    (key: string) =>
      write(
        storeId,
        read(storeId).filter((l) => l.key !== key),
      ),
    [storeId],
  );
  const clear = useCallback(() => write(storeId, []), [storeId]);

  const summary = useMemo(
    () => ({
      count: lines.reduce((n, l) => n + l.quantity, 0),
      totalCents: lines.reduce((sum, l) => sum + l.unitCents * l.quantity, 0),
    }),
    [lines],
  );

  return { lines, add, setQuantity, remove, clear, ...summary };
}
