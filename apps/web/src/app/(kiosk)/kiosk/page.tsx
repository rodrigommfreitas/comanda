import type { Metadata } from 'next';
import { KioskScreen } from '@/components/kiosk/kiosk-screen';

export const metadata: Metadata = { title: 'Quiosque' };

/** The kiosk: the store comes from the pairing (the device cookie), not from the address. */
export default function KioskPage() {
  return <KioskScreen />;
}
