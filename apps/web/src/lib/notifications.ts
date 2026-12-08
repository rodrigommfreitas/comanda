'use client';

import { useSyncExternalStore } from 'react';

export type NotificationState = NotificationPermission | 'unsupported';

/*
 * The permission has no event of its own in every browser: whoever asks for it notifies
 * the open screens (`listeners`). `useSyncExternalStore` reads it in the browser and
 * assumes 'unsupported' on the server, so the first paint HTML is the same on both.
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

/** Asks for the permission. Browsers only ask after a gesture: it is called on a click. */
export async function requestNotificationPermission(): Promise<void> {
  if (!('Notification' in window)) return;
  await Notification.requestPermission();
  for (const listener of listeners) listener();
}

/**
 * Shows the "ready" notification. Through the Service Worker (`registration.showNotification`)
 * whenever there is one: on Android, `new Notification()` throws, and only this way does
 * tapping the notification reopen the order (`notificationclick` in `public/sw.js`). The `tag`
 * is the order's: a second notification for the same order replaces the first instead of piling up.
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
