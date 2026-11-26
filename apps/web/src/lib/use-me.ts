'use client';

import { useEffect, useState } from 'react';
import type { Me } from '@comanda/contract';
import { api } from '@/lib/api';

/**
 * Quem tem sessão neste browser: `undefined` enquanto se pergunta, `null` sem sessão
 * (ou sem rede). As páginas públicas (menu, checkout) funcionam igual nos dois casos;
 * isto só muda o que se mostra (o link da conta, os campos preenchidos).
 */
export function useMe(): Me | null | undefined {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    api.me().then(
      (value) => !cancelled && setMe(value),
      () => !cancelled && setMe(null),
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return me;
}
