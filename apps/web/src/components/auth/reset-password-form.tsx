'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { Field, FormError, SubmitButton } from '@/components/form';

/**
 * The new password. The token comes in the link FRAGMENT (`#token=…`): the browser never
 * sends it to the server (it stays out of every log) nor in the `Referer`. It is read once
 * and removed from the address, so it stays out of the history and is not copied with the link.
 */
export function ResetPasswordForm() {
  const token = useRef<string | null>(null);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const fromHash = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (fromHash) {
      token.current = fromHash;
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get('password'));
    if (!token.current) {
      setError('O link está incompleto. Abra-o outra vez a partir do email, ou peça um novo.');
      return;
    }
    if (password !== String(data.get('repeat'))) {
      setError('As duas palavras-passe não são iguais.');
      return;
    }
    setPending(true);
    setError(null);
    try {
      await api.confirmPasswordReset({ token: token.current, password });
      setDone(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  if (done) {
    return (
      <div className="flex flex-col gap-4">
        <p role="status">
          Palavra-passe alterada. Por segurança, todas as sessões abertas foram terminadas.
        </p>
        <Link
          href="/login"
          className="self-start rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground hover:bg-primary/90"
        >
          Entrar
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <Field
        label="Nova palavra-passe"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={8}
        maxLength={200}
        required
        hint="Pelo menos 8 caracteres."
      />
      <Field
        label="Repetir a nova palavra-passe"
        name="repeat"
        type="password"
        autoComplete="new-password"
        required
      />
      <FormError message={error} />
      {error?.startsWith('Este link já não é válido') && (
        <Link href="/forgot-password" className="text-sm text-primary underline">
          Pedir um novo link
        </Link>
      )}
      <SubmitButton disabled={pending}>
        {pending ? 'A guardar…' : 'Guardar a nova palavra-passe'}
      </SubmitButton>
    </form>
  );
}
