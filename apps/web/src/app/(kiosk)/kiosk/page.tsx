import type { Metadata } from 'next';
import { AreaPlaceholder } from '@/components/area-placeholder';

export const metadata: Metadata = { title: 'Quiosque' };

export default function KioskPage() {
  return <AreaPlaceholder title="Quiosque" />;
}
