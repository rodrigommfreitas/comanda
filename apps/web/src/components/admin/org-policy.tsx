'use client';

import { useEffect, useState } from 'react';
import { api, errorMessage } from '@/lib/api';

/** The chain's store policy (owner only): may managers disable products? */
export function OrgPolicy({ orgId, orgName }: { orgId: string; orgName: string }) {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.organization(orgId).then(
      (org) => !cancelled && setAllowed(org.managersCanDisableProducts),
      (e: unknown) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  async function change(value: boolean) {
    // Changes right away (optimistic); if the server refuses, it goes back to what it was.
    const before = allowed;
    setAllowed(value);
    setSaving(true);
    setError(null);
    try {
      const org = await api.updateOrganization(orgId, { managersCanDisableProducts: value });
      setAllowed(org.managersCanDisableProducts);
    } catch (e) {
      setAllowed(before);
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  const hintId = `policy-hint-${orgId}`;
  return (
    <div className="flex flex-col gap-1">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={allowed ?? false}
          disabled={allowed === null || saving}
          onChange={(e) => void change(e.currentTarget.checked)}
          aria-describedby={hintId}
          className="size-4"
        />
        Os gerentes de {orgName} podem desativar produtos na sua loja
      </label>
      <p id={hintId} className="text-sm text-muted-foreground">
        Por exemplo, um produto que uma loja não serve. Os preços continuam a vir da tabela de cada
        loja. Fica na auditoria.
      </p>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
