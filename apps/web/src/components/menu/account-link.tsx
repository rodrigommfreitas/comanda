'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMe } from '@/lib/use-me';

/** At the top of the menu: "Os meus pedidos" with a session, "Entrar" without one (and back to this menu). */
export function AccountLink() {
  const me = useMe();
  const path = usePathname();
  if (me === undefined) return null; // still asking: nothing, rather than flickering
  return me ? (
    <Link href="/account" className="text-sm text-primary underline">
      Os meus pedidos
    </Link>
  ) : (
    <Link
      href={`/login?next=${encodeURIComponent(path)}`}
      className="text-sm text-primary underline"
    >
      Entrar
    </Link>
  );
}
