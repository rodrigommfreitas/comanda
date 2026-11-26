'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMe } from '@/lib/use-me';

/** No topo do menu: "Os meus pedidos" com sessão, "Entrar" sem ela (e volta a este menu). */
export function AccountLink() {
  const me = useMe();
  const path = usePathname();
  if (me === undefined) return null; // ainda a perguntar: nada, em vez de piscar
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
