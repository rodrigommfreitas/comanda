import type { Metadata } from 'next';
import { safeNext } from '@/lib/next-path';
import { RegisterForm } from '@/components/auth/register-form';

export const metadata: Metadata = { title: 'Criar conta' };

export default async function RegisterPage({ searchParams }: PageProps<'/register'>) {
  const next = safeNext((await searchParams).next);
  return (
    <main className="mx-auto flex max-w-sm flex-col gap-6 p-6">
      <h1 className="text-3xl font-semibold">Criar conta</h1>
      <RegisterForm next={next} />
    </main>
  );
}
