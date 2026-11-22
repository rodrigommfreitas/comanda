import type { OrderStatus } from '@comanda/contract';

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  awaiting_payment: 'À espera de pagamento',
  paid: 'Pago: vai entrar na cozinha',
  preparing: 'Em preparação',
  ready: 'Pronto para levantar',
  collected: 'Entregue',
  expired: 'Expirou sem pagamento',
  cancelled: 'Anulado',
};
