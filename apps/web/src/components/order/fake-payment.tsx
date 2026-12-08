'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { FakeIntent } from '@comanda/contract';
import { api, errorMessage } from '@/lib/api';
import { formatMoney } from '@/lib/format';

/**
 * The simulated "payment provider page". In a real integration it would be the Stripe
 * page. Approving here does NOT mark the order paid: the provider signs an event and
 * delivers it to the server's webhook, which is what decides.
 */
export function FakePayment({ intentId }: { intentId: string }) {
  const router = useRouter();
  const [intent, setIntent] = useState<FakeIntent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.fakeIntent(intentId).then(
      (i) => !cancelled && setIntent(i),
      (e: unknown) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [intentId]);

  async function decide(outcome: 'approve' | 'decline') {
    setPending(true);
    try {
      const result = await api.fakeDecision(intentId, { outcome });
      router.push(result.returnUrl);
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
    }
  }

  if (error) return <p role="alert">{error}</p>;
  if (!intent) return <p role="status">A carregar o pagamento…</p>;

  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-card p-6">
      <p className="text-sm text-muted-foreground">Fornecedor de pagamentos simulado</p>
      <p className="text-lg">{intent.description}</p>
      <p className="text-4xl font-bold">{formatMoney(intent.amountCents, intent.currency)}</p>
      {intent.status === 'pending' ? (
        <div className="flex gap-3">
          <button
            type="button"
            disabled={pending}
            onClick={() => void decide('approve')}
            className="flex-1 rounded-md bg-primary px-4 py-3 font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            Aceitar pagamento
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => void decide('decline')}
            className="flex-1 rounded-md border px-4 py-3 hover:bg-accent disabled:opacity-50"
          >
            Recusar
          </button>
        </div>
      ) : (
        <p>
          Este pagamento já foi {intent.status === 'succeeded' ? 'aceite' : 'recusado'}.{' '}
          <a href={intent.returnUrl} className="text-primary underline">
            Ver o pedido
          </a>
        </p>
      )}
    </div>
  );
}
