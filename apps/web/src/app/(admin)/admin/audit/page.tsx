import type { Metadata } from 'next';
import Link from 'next/link';
import { AuditLog } from '@/components/admin/audit-log';

export const metadata: Metadata = { title: 'Auditoria' };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** `/admin/audit?store=…` (the store) or `?org=…` (the organization and all its stores). */
export default async function AuditPage({ searchParams }: PageProps<'/admin/audit'>) {
  const params = await searchParams;
  const store = one(params.store);
  const org = one(params.org);
  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-6 p-6">
      <Link href="/admin" className="text-sm text-primary underline">
        Voltar ao backoffice
      </Link>
      <h1 className="text-3xl font-semibold">Auditoria</h1>
      {store ? (
        <AuditLog scope="store" id={store} />
      ) : org ? (
        <AuditLog scope="org" id={org} />
      ) : (
        <p>Escolha uma loja ou organização no backoffice.</p>
      )}
    </main>
  );
}
