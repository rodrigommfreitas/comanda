import type { Metadata } from 'next';
import { AreaPlaceholder } from '@/components/area-placeholder';

export const metadata: Metadata = { title: 'Cozinha' };

export default function KitchenPage() {
  return <AreaPlaceholder title="Cozinha" />;
}
