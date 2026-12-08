'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { Field, FormError } from '@/components/form';

/**
 * Deleting the account (GDPR). It sits inside a closed `<details>`, so it is not pressed by
 * accident, and it asks for the password again. The text says exactly what happens.
 */
export function DeleteAccount() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [deleted, setDeleted] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get('password'));
    setPending(true);
    setError(null);
    try {
      await api.deleteAccount({ password });
      setDeleted(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  if (deleted) {
    return (
      <div className="flex flex-col gap-2">
        <p role="status">A sua conta foi apagada, e todas as sessões terminaram.</p>
        <Link href="/" className="text-primary underline">
          Ir para o início
        </Link>
      </div>
    );
  }

  return (
    <details className="rounded-xl border border-danger/40 p-4">
      <summary className="cursor-pointer font-medium text-danger">Apagar a minha conta</summary>
      <div className="mt-3 flex flex-col gap-3">
        <ul className="list-disc pl-5 text-sm">
          <li>A conta e as sessões abertas (em todos os aparelhos) deixam de existir.</li>
          <li>
            Os pedidos ficam nas lojas, para as contas delas, mas sem o seu nome nem email, e deixam
            de aparecer aqui.
          </li>
          <li>Sai das equipas onde trabalha. Se for a única dona de uma cadeia, não é possível.</li>
          <li>Não se pode desfazer.</li>
        </ul>
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <Field
            label="Palavra-passe"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            hint="Para confirmar que é mesmo a pessoa desta conta."
          />
          <FormError message={error} />
          <button
            type="submit"
            disabled={pending}
            className="self-start rounded-md bg-danger px-4 py-2 font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
          >
            {pending ? 'A apagar…' : 'Apagar a conta para sempre'}
          </button>
        </form>
      </div>
    </details>
  );
}
