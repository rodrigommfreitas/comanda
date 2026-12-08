import type { Metadata } from 'next';
import { PosScreen } from '@/components/pos/pos-screen';
import { StorePicker } from '@/components/screens/store-picker';

export const metadata: Metadata = { title: 'Caixa' };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The counter: `?store=…` picks the store (with the session of a person with a role there). */
export default async function PosPage({ searchParams }: PageProps<'/pos'>) {
  const store = one((await searchParams).store);
  if (store) return <PosScreen storeId={store} />;
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <h1 className="text-3xl font-semibold">Caixa</h1>
      <StorePicker basePath="/pos" />
    </main>
  );
}
