import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AccountLink } from '@/components/menu/account-link';
import { CartBar } from '@/components/menu/cart-bar';
import { MenuLiveUpdates } from '@/components/menu/menu-live-updates';
import { ProductCard } from '@/components/menu/product-card';
import { fetchStoreMenu } from '@/lib/server-api';

/**
 * A store's online menu. Server component: the HTML arrives with the menu already, and the
 * first paint does not wait for JavaScript. Only the product detail is interactive.
 */
export async function generateMetadata({ params }: PageProps<'/[org]/[store]'>): Promise<Metadata> {
  const { org, store } = await params;
  const menu = await fetchStoreMenu(org, store);
  return { title: menu ? menu.store.name : 'Loja não encontrada' };
}

export default async function StoreMenuPage({ params }: PageProps<'/[org]/[store]'>) {
  const { org, store } = await params;
  const menu = await fetchStoreMenu(org, store);
  if (!menu) notFound();

  return (
    <div className="mx-auto flex max-w-3xl flex-col">
      <header className="flex flex-col gap-1 p-4 pb-2">
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">{menu.organization.name}</p>
          <AccountLink />
        </div>
        <h1 className="text-3xl font-bold">{menu.store.name}</h1>
      </header>

      <nav
        aria-label="Categorias"
        className="sticky top-0 z-10 border-b bg-background/95 px-4 py-2 backdrop-blur"
      >
        <ul className="flex gap-2 overflow-x-auto">
          {menu.categories.map((category) => (
            <li key={category.id}>
              <a
                href={`#cat-${category.id}`}
                className="block whitespace-nowrap rounded-full border px-3 py-1 text-sm hover:bg-accent"
              >
                {category.name}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <main className="flex flex-col gap-8 p-4">
        {menu.categories.map((category) => (
          <section
            key={category.id}
            id={`cat-${category.id}`}
            aria-labelledby={`cat-${category.id}-title`}
            className="scroll-mt-16"
          >
            <h2 id={`cat-${category.id}-title`} className="mb-3 text-xl font-semibold">
              {category.name}
            </h2>
            <ul className="flex flex-col gap-3">
              {category.products.map((product) => (
                <li key={product.id}>
                  <ProductCard product={product} currency={menu.currency} storeId={menu.store.id} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </main>
      <MenuLiveUpdates storeId={menu.store.id} />
      <CartBar
        storeId={menu.store.id}
        currency={menu.currency}
        checkoutHref={`/${org}/${store}/checkout`}
      />
    </div>
  );
}
