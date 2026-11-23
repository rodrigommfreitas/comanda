import { badRequest } from './errors.ts';

/**
 * Cursor de paginação: a posição do último item visto (data + id), em base64url. É
 * opaco para o cliente, que só o devolve. A página seguinte pede "o que vem depois
 * deste", com o índice { …, data: -1, _id: -1 }: o custo não cresce com o número da
 * página, ao contrário do `skip`.
 */
export interface CursorPosition {
  at: Date;
  id: string;
}

export function encodeCursor(position: CursorPosition): string {
  return Buffer.from(`${position.at.toISOString()}|${position.id}`).toString('base64url');
}

/** Um cursor estragado ou inventado é um erro do cliente (400), não do servidor. */
export function decodeCursor(cursor: string | undefined): CursorPosition | null {
  if (cursor === undefined) return null;
  const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const at = new Date(iso ?? '');
  if (!id || Number.isNaN(at.getTime())) throw badRequest('Cursor inválido');
  return { at, id };
}

/**
 * O filtro "depois deste cursor" numa ordenação decrescente por (campo, _id): ou a data
 * é anterior, ou é a mesma e o id é menor (o id desempata itens com a mesma data).
 */
export function afterCursor(field: string, position: CursorPosition | null) {
  if (!position) return {};
  return {
    $or: [{ [field]: { $lt: position.at } }, { [field]: position.at, _id: { $lt: position.id } }],
  };
}
