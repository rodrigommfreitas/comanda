import type { Metadata } from 'next';
import { PairingScreen } from '@/components/devices/pairing-screen';

export const metadata: Metadata = { title: 'Emparelhar' };

/** An unpaired screen: the kiosk, a KDS or the status board, still without a store. */
export default function PairPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col items-center justify-center gap-8 p-6">
      <h1 className="text-3xl font-semibold">Emparelhar este ecrã</h1>
      <PairingScreen />
    </main>
  );
}
