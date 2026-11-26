import type { Metadata } from 'next';
import { AccountScreen } from '@/components/account/account-screen';

export const metadata: Metadata = { title: 'A minha conta' };

export default function AccountPage() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <h1 className="text-3xl font-semibold">A minha conta</h1>
      <AccountScreen />
    </main>
  );
}
