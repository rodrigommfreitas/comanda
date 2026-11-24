import type { Metadata } from 'next';
import Link from 'next/link';
import { Sessions } from '@/components/account/sessions';

export const metadata: Metadata = { title: 'As minhas sessões' };

export default function SessionsPage() {
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <Link href="/admin" className="text-sm text-primary underline">
        Voltar ao backoffice
      </Link>
      <h1 className="text-3xl font-semibold">As minhas sessões</h1>
      <Sessions />
    </main>
  );
}
