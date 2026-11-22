'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { Field, FormError, SubmitButton } from '@/components/form';

export function RegisterForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      // O registo já abre a sessão: segue diretamente para o backoffice.
      await api.register({
        name: String(data.get('name')),
        email: String(data.get('email')),
        password: String(data.get('password')),
      });
      router.push('/admin');
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <Field label="Nome" name="name" autoComplete="name" required maxLength={100} />
      <Field label="Email" name="email" type="email" autoComplete="email" required />
      <Field
        label="Palavra-passe"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        minLength={8}
        hint="Pelo menos 8 caracteres."
      />
      <FormError message={error} />
      <SubmitButton disabled={pending}>{pending ? 'A criar…' : 'Criar conta'}</SubmitButton>
      <p className="text-sm text-muted-foreground">
        Já tem conta?{' '}
        <Link href="/login" className="text-primary underline">
          Entrar
        </Link>
      </p>
    </form>
  );
}
