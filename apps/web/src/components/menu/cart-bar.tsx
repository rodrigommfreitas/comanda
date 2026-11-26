'use client';

import Link from 'next/link';
import { useCart } from '@/lib/cart';
import { formatMoney } from '@/lib/format';
import { useOnline } from '@/lib/use-online';

/**
 * A barra do carrinho no fundo do menu. É uma região live: anuncia o que se adicionou, e
 * também que se perdeu a rede. Sem rede o menu pode vir da cópia do Service Worker (talvez
 * desatualizada), e não se pode pagar: a barra avisa em vez de levar ao checkout.
 */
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
  const online = useOnline();
  return (
    <div role="status" className="sticky bottom-0 flex flex-col gap-2 p-4">
      {!online && (
        <p className="rounded-lg border-2 border-warning bg-background px-4 py-3 font-medium">
          Sem ligação. O menu pode estar desatualizado, e só pode encomendar quando a rede voltar.
        </p>
      )}
      {online && count > 0 && (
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
