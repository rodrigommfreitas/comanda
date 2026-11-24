import type { Metadata } from 'next';
import { AcceptInvite } from '@/components/team/accept-invite';

export const metadata: Metadata = { title: 'Convite' };

export default async function InvitePage({ params }: PageProps<'/invite/[token]'>) {
  const { token } = await params;
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-6 p-6">
      <h1 className="text-3xl font-semibold">Convite para a equipa</h1>
      <AcceptInvite token={token} />
    </main>
  );
}
