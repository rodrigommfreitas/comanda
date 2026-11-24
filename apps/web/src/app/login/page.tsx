import type { Metadata } from 'next';
import { safeNext } from '@/lib/next-path';
import { LoginForm } from '@/components/auth/login-form';

export const metadata: Metadata = { title: 'Entrar' };

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const next = safeNext((await searchParams).next);
  return (
    <main className="mx-auto flex max-w-sm flex-col gap-6 p-6">
      <h1 className="text-3xl font-semibold">Entrar</h1>
      <LoginForm next={next} />
    </main>
  );
}
