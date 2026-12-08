'use client';

import { useEffect, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { Team } from '@/components/admin/team';

/**
 * Decides what to show before mounting the team: an owner (organization role) manages
 * everything; a store manager only cashier and kitchen. It is a convenience: the server decides (403).
 */
export function TeamAccess({ scope }: { scope: { kind: 'org' | 'store'; id: string } }) {
  const [limited, setLimited] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.me().then(
      (me) => {
        if (scope.kind === 'org') return setLimited(false);
        const store = me.stores.find((s) => s.id === scope.id);
        const owner = me.organizations.some(
          (o) => o.role === 'org_owner' && (!store || o.id === store.organizationId),
        );
        setLimited(!owner);
      },
      (e: unknown) => setError(errorMessage(e)),
    );
  }, [scope.kind, scope.id]);

  if (error) return <p role="alert">{error}</p>;
  if (limited === null) return <p role="status">A carregar…</p>;
  return <Team scope={{ kind: scope.kind, id: scope.id }} limited={limited} />;
}
