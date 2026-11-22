/** Violação de um índice único (código 11000 do MongoDB): email ou slug repetido. */
export function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}
