import type { Metadata } from 'next';
import Link from 'next/link';
import { TeamAccess } from '@/components/admin/team-access';

export const metadata: Metadata = { title: 'Equipa' };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** `/admin/team?store=…` (the store) or `?org=…` (the organization). */
export default async function TeamPage({ searchParams }: PageProps<'/admin/team'>) {
  const params = await searchParams;
  const store = one(params.store);
  const org = one(params.org);
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-6">
      <Link href="/admin" className="text-sm text-primary underline">
        Voltar ao backoffice
      </Link>
      <h1 className="text-3xl font-semibold">Equipa</h1>
      {store ? (
        <TeamAccess scope={{ kind: 'store', id: store }} />
      ) : org ? (
        <TeamAccess scope={{ kind: 'org', id: org }} />
      ) : (
        <p>Escolha uma loja ou organização no backoffice.</p>
      )}
    </main>
  );
}
