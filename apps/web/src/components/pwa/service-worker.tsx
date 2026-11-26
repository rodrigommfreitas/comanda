'use client';

import { useEffect } from 'react';

/**
 * Regista o Service Worker (`public/sw.js`). Só o menu online e o quiosque o incluem: o
 * backoffice, a cozinha e a caixa precisam de dados frescos, e não ganham nada com uma
 * cópia guardada.
 *
 * Em produção, `?static=1` deixa o Service Worker guardar também `/_next/static` (nomes
 * com hash). Em desenvolvimento não: os nomes não mudam e partiriam o hot reload.
 */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const url = process.env.NODE_ENV === 'production' ? '/sw.js?static=1' : '/sw.js';
    navigator.serviceWorker.register(url, { scope: '/' }).catch(() => {
      // Sem Service Worker (HTTP fora de localhost, modo privado): a página funciona igual,
      // só não abre sem rede.
    });
  }, []);
  return null;
}
