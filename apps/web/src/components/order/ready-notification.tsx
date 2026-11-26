'use client';

import { requestNotificationPermission, useNotificationPermission } from '@/lib/notifications';

/**
 * "Avisar-me quando estiver pronto". O aviso só aparece com a página escondida (outro
 * separador, ecrã bloqueado): com ela à vista, o estado já muda no ecrã. Funciona enquanto
 * a página estiver aberta, porque o aviso vem do SSE da página; com o separador fechado
 * seria preciso Web Push (fica de fora: ver `docs/plano.md`).
 */
export function ReadyNotification() {
  const permission = useNotificationPermission();
  if (permission === 'unsupported') return null;
  if (permission === 'granted') {
    return (
      <p className="text-sm text-muted-foreground">
        Os avisos estão ligados: recebe um quando o pedido estiver pronto, mesmo noutro separador.
      </p>
    );
  }
  if (permission === 'denied') {
    return (
      <p className="text-sm text-muted-foreground">
        Os avisos estão bloqueados neste browser. Pode ligá-los nas definições do site, ou manter
        esta página aberta: o estado atualiza-se sozinho.
      </p>
    );
  }
  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        onClick={() => void requestNotificationPermission()}
        aria-describedby="ready-notification-hint"
        className="rounded-lg border px-4 py-2 font-medium hover:bg-accent focus-visible:outline-2"
      >
        Avisar-me quando estiver pronto
      </button>
      <p id="ready-notification-hint" className="text-sm text-muted-foreground">
        O browser vai pedir autorização para mostrar avisos.
      </p>
    </div>
  );
}
