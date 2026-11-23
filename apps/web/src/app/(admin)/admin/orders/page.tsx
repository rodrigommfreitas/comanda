import type { Metadata } from 'next';
import Link from 'next/link';
import { StoreOrders } from '@/components/admin/store-orders';

export const metadata: Metadata = { title: 'Pedidos da loja' };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** `/admin/orders?store=…`: os pedidos da loja, para o gerente anular e reembolsar. */
export default async function StoreOrdersPage({ searchParams }: PageProps<'/admin/orders'>) {
  const store = one((await searchParams).store);
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 p-6">
      <Link href="/admin" className="text-sm text-primary underline">
        Voltar ao backoffice
      </Link>
      <h1 className="text-3xl font-semibold">Pedidos da loja</h1>
      {store ? <StoreOrders storeId={store} /> : <p>Escolha uma loja no backoffice.</p>}
    </main>
  );
}
