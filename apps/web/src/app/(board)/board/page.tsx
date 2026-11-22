import type { Metadata } from 'next';
import { AreaPlaceholder } from '@/components/area-placeholder';

export const metadata: Metadata = { title: 'Ecrã de estado' };

export default function BoardPage() {
  return <AreaPlaceholder title="Ecrã de estado" />;
}
