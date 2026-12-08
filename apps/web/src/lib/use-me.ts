'use client';

import { useEffect, useState } from 'react';
import type { Me } from '@comanda/contract';
import { api } from '@/lib/api';

/**
 * Who has a session in this browser: `undefined` while asking, `null` without a session
 * (or without a network). Public pages (menu, checkout) work the same in both cases;
 * this only changes what is shown (the account link, the pre-filled fields).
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
