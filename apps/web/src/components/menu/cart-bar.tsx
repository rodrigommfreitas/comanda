'use client';

import Link from 'next/link';
import { useCart } from '@/lib/cart';
import { formatMoney } from '@/lib/format';

/** A barra do carrinho no fundo do menu. É uma região live: anuncia o que se adicionou. */
export function CartBar({
  storeId,
  currency,
  checkoutHref,
}: {
  storeId: string;
  currency: string;
  checkoutHref: string;
}) {
  const { count, totalCents } = useCart(storeId);
  return (
    <div role="status" className="sticky bottom-0 p-4">
      {count > 0 && (
        <Link
          href={checkoutHref}
          className="flex items-center justify-between rounded-lg bg-primary px-4 py-3 font-medium text-primary-foreground shadow-lg hover:bg-primary/90"
        >
          <span>
            Ver pedido · {count} {count === 1 ? 'item' : 'itens'}
          </span>
          <span>{formatMoney(totalCents, currency)}</span>
        </Link>
      )}
    </div>
  );
}
