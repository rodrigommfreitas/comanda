import type { Metadata } from 'next';
import { ResetPasswordForm } from '@/components/auth/reset-password-form';

// O token vai no fragmento (que nunca entra no `Referer`); `no-referrer` é uma camada a
// mais, para esta página nunca dizer a outro site de onde se veio.
export const metadata: Metadata = { title: 'Nova palavra-passe', referrer: 'no-referrer' };

export default function ResetPasswordPage() {
  return (
    <main className="mx-auto flex max-w-sm flex-col gap-6 p-6">
      <h1 className="text-3xl font-semibold">Nova palavra-passe</h1>
      <ResetPasswordForm />
    </main>
  );
}
