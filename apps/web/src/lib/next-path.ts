/**
 * Where to go after logging in (`?next=/invite/…`). Only paths in this app: "/something",
 * and never "//another-site" or "https://…", otherwise the link could send someone to a
 * fake site after login (open redirect).
 */
export function safeNext(value: string | string[] | undefined, fallback = '/admin'): string {
  const next = Array.isArray(value) ? value[0] : value;
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) {
    return fallback;
  }
  return next;
}
