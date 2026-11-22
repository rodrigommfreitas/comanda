import type { Metadata } from 'next';
import { AreaPlaceholder } from '@/components/area-placeholder';

export const metadata: Metadata = { title: 'Emparelhar' };

/** Ecrã por emparelhar: mostrará o código em grande e esperará pelo SSE `pairing.approved`. */
export default function PairPage() {
  return <AreaPlaceholder title="Emparelhar este ecrã" />;
}
