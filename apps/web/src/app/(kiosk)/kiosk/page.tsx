import type { Metadata } from 'next';
import { KioskScreen } from '@/components/kiosk/kiosk-screen';

export const metadata: Metadata = { title: 'Quiosque' };

/** O quiosque: a loja vem do emparelhamento (o cookie do dispositivo), não do endereço. */
export default function KioskPage() {
  return <KioskScreen />;
}
