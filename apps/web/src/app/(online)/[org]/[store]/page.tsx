import { AreaPlaceholder } from '@/components/area-placeholder';

export default async function StoreMenuPage({ params }: PageProps<'/[org]/[store]'>) {
  const { org, store } = await params;
  return (
    <AreaPlaceholder title="Menu">
      <p>
        Organização <code>{org}</code>, loja <code>{store}</code>.
      </p>
    </AreaPlaceholder>
  );
}
