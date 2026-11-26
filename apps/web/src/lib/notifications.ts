'use client';

import { useSyncExternalStore } from 'react';

export type NotificationState = NotificationPermission | 'unsupported';

/*
 * A permissão não tem um evento próprio em todos os browsers: quem a pede avisa os
 * ecrãs abertos (`listeners`). `useSyncExternalStore` lê-a no browser e assume
 * 'unsupported' no servidor, para o HTML da primeira pintura ser igual nos dois.
 */
const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

function current(): NotificationState {
  return 'Notification' in window ? Notification.permission : 'unsupported';
}

export function useNotificationPermission(): NotificationState {
  return useSyncExternalStore(subscribe, current, () => 'unsupported');
}

/** Pede a permissão. Os browsers só perguntam depois de um gesto: chama-se num clique. */
export async function requestNotificationPermission(): Promise<void> {
  if (!('Notification' in window)) return;
  await Notification.requestPermission();
  for (const listener of listeners) listener();
}

/**
 * Mostra o aviso "pronto". Pelo Service Worker (`registration.showNotification`) sempre
 * que há um: no Android, `new Notification()` dá erro, e só assim o toque no aviso volta
 * a abrir o pedido (`notificationclick` em `public/sw.js`). A `tag` é a do pedido: um
 * segundo aviso do mesmo pedido substitui o primeiro em vez de se acumular.
 */
export async function showReadyNotification(number: string, url: string): Promise<void> {
  if (current() !== 'granted') return;
  const title = `O pedido ${number} está pronto`;
  const options: NotificationOptions = {
    body: 'Pode levantá-lo no balcão.',
    tag: `order:${url}`,
    data: { url },
    lang: 'pt-PT',
  };
  const registration = await navigator.serviceWorker?.getRegistration();
  if (registration) await registration.showNotification(title, options);
  else new Notification(title, options);
}
