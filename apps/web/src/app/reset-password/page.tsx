import type { Metadata } from 'next';
import { ResetPasswordForm } from '@/components/auth/reset-password-form';

// The token goes in the fragment (which never enters the `Referer`); `no-referrer` is an extra
// layer, so this page never tells another site where the visitor came from.
export const metadata: Metadata = { title: 'Nova palavra-passe', referrer: 'no-referrer' };

export default function ResetPasswordPage() {
  return (
    <main className="mx-auto flex max-w-sm flex-col gap-6 p-6">
      <h1 className="text-3xl font-semibold">Nova palavra-passe</h1>
      <ResetPasswordForm />
    </main>
  );
}
