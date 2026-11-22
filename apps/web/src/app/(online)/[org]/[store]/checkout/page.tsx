import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CheckoutForm } from '@/components/checkout/checkout-form';
import { fetchStoreMenu } from '@/lib/server-api';

export const metadata: Metadata = { title: 'Finalizar pedido' };

export default async function CheckoutPage({ params }: PageProps<'/[org]/[store]/checkout'>) {
  const { org, store } = await params;
  const menu = await fetchStoreMenu(org, store);
  if (!menu) notFound();
  const menuHref = `/${org}/${store}`;
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-6 p-4">
      <Link href={menuHref} className="text-sm text-primary underline">
        ← Voltar ao menu
      </Link>
      <h1 className="text-3xl font-bold">{menu.store.name}</h1>
      <CheckoutForm storeId={menu.store.id} currency={menu.currency} menuHref={menuHref} />
    </main>
  );
}
