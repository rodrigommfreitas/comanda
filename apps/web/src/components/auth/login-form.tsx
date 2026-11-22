'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { Field, FormError, SubmitButton } from '@/components/form';

export function LoginForm() {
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
      router.push('/admin');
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
      <p className="text-sm text-muted-foreground">
        Sem conta?{' '}
        <Link href="/register" className="text-primary underline">
          Criar conta
        </Link>
      </p>
    </form>
  );
}
