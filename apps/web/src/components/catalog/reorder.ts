/**
 * Mover um item uma posição para cima (-1) ou para baixo (+1), numa lista já ordenada.
 * Volta a numerar todos de 10 em 10 (os `sortOrder` podem estar repetidos, ex.: todos 0,
 * e trocar dois iguais não mudava nada) e devolve SÓ os que mudaram: são os pedidos a
 * fazer.
 */
export function reorder<T extends { id: string; sortOrder: number }>(
  items: readonly T[],
  index: number,
  delta: -1 | 1,
): { item: T; sortOrder: number }[] {
  const target = index + delta;
  if (target < 0 || target >= items.length) return [];
  const next = [...items];
  const [moved] = next.splice(index, 1);
  if (!moved) return [];
  next.splice(target, 0, moved);
  return next
    .map((item, i) => ({ item, sortOrder: i * 10 }))
    .filter(({ item, sortOrder }) => item.sortOrder !== sortOrder);
}
