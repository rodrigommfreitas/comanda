import { badRequest } from './errors.ts';

/**
 * Pagination cursor: the position of the last item seen (date + id), in base64url. It is
 * opaque to the client, which only sends it back. The next page asks for "what comes after
 * this one", with the index { …, date: -1, _id: -1 }: the cost does not grow with the page
 * number, unlike `skip`.
 */
export interface CursorPosition {
  at: Date;
  id: string;
}

export function encodeCursor(position: CursorPosition): string {
  return Buffer.from(`${position.at.toISOString()}|${position.id}`).toString('base64url');
}

/** A broken or made-up cursor is a client error (400), not a server one. */
export function decodeCursor(cursor: string | undefined): CursorPosition | null {
  if (cursor === undefined) return null;
  const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const at = new Date(iso ?? '');
  if (!id || Number.isNaN(at.getTime())) throw badRequest('Cursor inválido');
  return { at, id };
}

/**
 * The "after this cursor" filter for a descending sort by (field, _id): either the date
 * is earlier, or it is the same and the id is smaller (the id breaks ties between items with the same date).
 */
export function afterCursor(field: string, position: CursorPosition | null) {
  if (!position) return {};
  return {
    $or: [{ [field]: { $lt: position.at } }, { [field]: position.at, _id: { $lt: position.id } }],
  };
}
