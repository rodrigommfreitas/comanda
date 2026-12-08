/** Unique index violation (MongoDB code 11000): a repeated email or slug. */
export function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}
