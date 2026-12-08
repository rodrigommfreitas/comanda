import type { Metadata } from 'next';
import { MenuPreviewScreen } from '@/components/catalog/menu-preview';

export const metadata: Metadata = { title: 'Pré-visualização do menu' };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** `/admin/catalog/preview?org=&store=&version=draft|<id>`: the menu as the customer would see it. */
export default async function PreviewPage({ searchParams }: PageProps<'/admin/catalog/preview'>) {
  const params = await searchParams;
  const org = one(params.org);
  const store = one(params.store);
  const version = one(params.version) ?? 'draft';
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-6">
      {org && store ? (
        <MenuPreviewScreen orgId={org} storeId={store} version={version} />
      ) : (
        <p>Escolha uma organização e uma loja no editor do catálogo.</p>
      )}
    </main>
  );
}
