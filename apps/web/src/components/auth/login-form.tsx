'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { Field, FormError, SubmitButton } from '@/components/form';

/** `next`: where to go after logging in (already validated by `safeNext`). */
export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      await api.login({ email: String(data.get('email')), password: String(data.get('password')) });
      router.push(next);
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <Field label="Email" name="email" type="email" autoComplete="email" required />
      <Field
        label="Palavra-passe"
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      <FormError message={error} />
      <SubmitButton disabled={pending}>{pending ? 'A entrar…' : 'Entrar'}</SubmitButton>
      <Link href="/forgot-password" className="self-start text-sm text-primary underline">
        Esqueci-me da palavra-passe
      </Link>
      <p className="text-sm text-muted-foreground">
        Sem conta?{' '}
        <Link
          href={`/register?next=${encodeURIComponent(next)}`}
          className="text-primary underline"
        >
          Criar conta
        </Link>
      </p>
    </form>
  );
}
