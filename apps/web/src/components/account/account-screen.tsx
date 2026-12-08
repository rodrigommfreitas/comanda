'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Me } from '@comanda/contract';
import { api, ApiRequestError, errorMessage } from '@/lib/api';
import { DeleteAccount } from './delete-account';
import { MyOrders } from './my-orders';

/** The account: my orders, the sessions and deleting the account. Without a session, it goes to login. */
export function AccountScreen() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.me().then(setMe, (e: unknown) => {
      if (e instanceof ApiRequestError && e.status === 401) router.replace('/login?next=/account');
      else setError(errorMessage(e));
    });
  }, [router]);

  if (error) return <p role="alert">{error}</p>;
  if (!me) return <p role="status">A carregar…</p>;
  const staff = me.organizations.length > 0 || me.stores.length > 0;

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <p>
          Sessão de <strong>{me.user.name}</strong> ({me.user.email})
        </p>
        <Link href="/account/sessions" className="text-primary underline">
          As minhas sessões
        </Link>
        {staff && (
          <Link href="/admin" className="text-primary underline">
            Backoffice
          </Link>
        )}
      </div>
      <section aria-labelledby="my-orders-title" className="flex flex-col gap-3">
        <h2 id="my-orders-title" className="text-2xl font-semibold">
          Os meus pedidos
        </h2>
        <MyOrders />
      </section>
      <section aria-labelledby="danger-title" className="flex flex-col gap-3">
        <h2 id="danger-title" className="text-2xl font-semibold">
          Os meus dados
        </h2>
        <DeleteAccount />
      </section>
    </div>
  );
}
