import type { Metadata } from 'next';
import Link from 'next/link';
import { ReportsScreen } from '@/components/reports/reports-screen';

export const metadata: Metadata = { title: 'Relatórios' };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** `/admin/reports?org=…` (the chain: owner and analyst) or `?store=…` (the store: the manager too). */
export default async function ReportsPage({ searchParams }: PageProps<'/admin/reports'>) {
  const params = await searchParams;
  const store = one(params.store);
  const org = one(params.org);
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 p-6">
      <Link href="/admin" className="text-sm text-primary underline">
        Voltar ao backoffice
      </Link>
      <h1 className="text-3xl font-semibold">Relatórios</h1>
      {store ? (
        <ReportsScreen scope={{ kind: 'store', id: store }} />
      ) : org ? (
        <ReportsScreen scope={{ kind: 'org', id: org }} />
      ) : (
        <p>Escolha uma loja ou organização no backoffice.</p>
      )}
    </main>
  );
}
