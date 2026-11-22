import type { Metadata } from 'next';
import { OrderTracking } from '@/components/order/order-tracking';

export const metadata: Metadata = { title: 'O seu pedido' };

export default async function OrderTrackingPage({ params }: PageProps<'/o/[id]'>) {
  const { id } = await params;
  return (
    <main className="mx-auto flex max-w-md flex-col gap-6 p-6">
      <h1 className="text-2xl font-semibold">O seu pedido</h1>
      <OrderTracking orderId={id} />
    </main>
  );
}
