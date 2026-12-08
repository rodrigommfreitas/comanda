'use client';

import { useEffect } from 'react';

/**
 * Registers the Service Worker (`public/sw.js`). Only the online menu and the kiosk include
 * it: the backoffice, the kitchen and the counter need fresh data, and gain nothing from a
 * cached copy.
 *
 * In production, `?static=1` lets the Service Worker also cache `/_next/static` (hashed
 * names). Not in development: the names do not change and would break hot reload.
 */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const url = process.env.NODE_ENV === 'production' ? '/sw.js?static=1' : '/sw.js';
    navigator.serviceWorker.register(url, { scope: '/' }).catch(() => {
      // No Service Worker (HTTP outside localhost, private mode): the page works the same,
      // it just does not open offline.
    });
  }, []);
  return null;
}
