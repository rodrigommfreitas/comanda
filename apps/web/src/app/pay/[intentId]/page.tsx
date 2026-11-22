import type { Metadata } from 'next';
import { FakePayment } from '@/components/order/fake-payment';

export const metadata: Metadata = { title: 'Pagamento' };

export default async function PayPage({ params }: PageProps<'/pay/[intentId]'>) {
  const { intentId } = await params;
  return (
    <main className="mx-auto flex max-w-md flex-col gap-6 p-6">
      <h1 className="text-2xl font-semibold">Pagamento</h1>
      <FakePayment intentId={intentId} />
    </main>
  );
}
