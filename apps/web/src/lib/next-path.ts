/**
 * Para onde ir depois de entrar (`?next=/invite/…`). Só caminhos desta app: "/algo", e
 * nunca "//outro-site" nem "https://…", senão a ligação servia para mandar alguém para
 * um site falso depois do login (open redirect).
 */
export function safeNext(value: string | string[] | undefined, fallback = '/admin'): string {
  const next = Array.isArray(value) ? value[0] : value;
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) {
    return fallback;
  }
  return next;
}
