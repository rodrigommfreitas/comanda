import { AreaPlaceholder } from '@/components/area-placeholder';

export default async function OrderTrackingPage({ params }: PageProps<'/o/[id]'>) {
  const { id } = await params;
  return (
    <AreaPlaceholder title="Acompanhar pedido">
      <p>
        Pedido <code>{id}</code>.
      </p>
    </AreaPlaceholder>
  );
}
