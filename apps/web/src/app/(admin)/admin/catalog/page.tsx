import type { Metadata } from 'next';
import Link from 'next/link';
import { CatalogEditor } from '@/components/catalog/catalog-editor';

export const metadata: Metadata = { title: 'Catálogo' };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** `/admin/catalog?org=…`: o editor do catálogo (dono e gestor de menu). */
export default async function CatalogPage({ searchParams }: PageProps<'/admin/catalog'>) {
  const org = one((await searchParams).org);
  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-6 p-6">
      <Link href="/admin" className="text-sm text-primary underline">
        Voltar ao backoffice
      </Link>
      <h1 className="text-3xl font-semibold">Catálogo</h1>
      {org ? <CatalogEditor orgId={org} /> : <p>Escolha uma organização no backoffice.</p>}
    </main>
  );
}
