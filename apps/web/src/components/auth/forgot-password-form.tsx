'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { Field, FormError, SubmitButton } from '@/components/form';

/**
 * "Esqueci-me da palavra-passe". After sending, the page says the SAME whether the account
 * exists or not (like the API, which always answers 202): nobody finds out here which
 * emails are registered.
 */
export function ForgotPasswordForm() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get('email'));
    setPending(true);
    setError(null);
    try {
      await api.requestPasswordReset({ email });
      setSentTo(email);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  if (sentTo) {
    return (
      <div className="flex flex-col gap-4">
        <p role="status">
          Se existir uma conta com <strong>{sentTo}</strong>, enviámos um link para escolher uma
          nova palavra-passe. O link vale 30 minutos.
        </p>
        <p className="text-sm text-muted-foreground">
          Não chegou? Veja a pasta de spam, ou{' '}
          <button type="button" onClick={() => setSentTo(null)} className="text-primary underline">
            peça outra vez
          </button>
          .
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <Field
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        required
        hint="O email com que criou a conta."
      />
      <FormError message={error} />
      <SubmitButton disabled={pending}>{pending ? 'A enviar…' : 'Enviar o link'}</SubmitButton>
      <p className="text-sm text-muted-foreground">
        Lembrou-se?{' '}
        <Link href="/login" className="text-primary underline">
          Entrar
        </Link>
      </p>
    </form>
  );
}
