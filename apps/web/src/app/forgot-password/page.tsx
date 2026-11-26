import type { Metadata } from 'next';
import { ForgotPasswordForm } from '@/components/auth/forgot-password-form';

export const metadata: Metadata = { title: 'Recuperar a palavra-passe' };

export default function ForgotPasswordPage() {
  return (
    <main className="mx-auto flex max-w-sm flex-col gap-6 p-6">
      <h1 className="text-3xl font-semibold">Recuperar a palavra-passe</h1>
      <ForgotPasswordForm />
    </main>
  );
}
