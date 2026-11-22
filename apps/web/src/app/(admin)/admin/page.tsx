import type { Metadata } from 'next';
import { AreaPlaceholder } from '@/components/area-placeholder';

export const metadata: Metadata = { title: 'Backoffice' };

export default function AdminPage() {
  return <AreaPlaceholder title="Backoffice" />;
}
