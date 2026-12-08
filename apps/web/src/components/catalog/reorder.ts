/**
 * Moves an item one position up (-1) or down (+1), in an already sorted list.
 * Renumbers them all in steps of 10 (the `sortOrder` values may repeat, e.g. all 0, and
 * swapping two equal ones changed nothing) and returns ONLY those that changed: they are
 * the requests to make.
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
