import type { Allergen } from '@comanda/contract';
import { ALLERGEN_LABEL } from '@/lib/format';

/**
 * Os textos da interface em PT e EN (quiosque). Os nomes dos produtos vêm do catálogo e
 * ficam como estão: traduzir o catálogo é outra funcionalidade.
 *
 * Um objeto por idioma com as MESMAS chaves: o TypeScript recusa uma tradução em falta.
 */
const pt = {
  allergens: 'Alérgenos',
  chooseOne: '(escolha 1)',
  chooseRange: (min: number, max: number) => `(escolha ${min} a ${max})`,
  optionalUpTo: (max: number) => `(opcional, até ${max})`,
  quantity: 'Quantidade',
  notes: 'Notas para a cozinha (opcional)',
  total: 'Total',
  missing: 'Falta escolher',
  close: 'Fechar',
  add: 'Adicionar',
  soldOut: 'Esgotado',
  // quiosque
  welcome: 'Bem-vindo',
  eatIn: 'Comer aqui',
  takeAway: 'Levar',
  howToEat: 'Como quer o pedido?',
  yourOrder: 'O seu pedido',
  emptyCart: 'Toque num produto para o adicionar.',
  remove: 'Remover',
  less: 'Menos um',
  more: 'Mais um',
  vatIncluded: '(IVA incluído)',
  payHere: 'Pagar aqui com cartão',
  payAtCounter: 'Pagar na caixa',
  startOver: 'Recomeçar',
  stillThere: 'Ainda está aí?',
  stillThereHint: 'Sem resposta, o pedido é apagado dentro de momentos.',
  continueOrder: 'Continuar o pedido',
  yourNumber: 'O seu número',
  goToCounter: 'Dirija-se à caixa para pagar. Depois, acompanhe o número no ecrã.',
  paidWatchBoard: 'Pagamento aceite. Acompanhe o número no ecrã.',
  terminal: 'Terminal de pagamento (simulado)',
  approve: 'Aproximar o cartão',
  decline: 'Cancelar pagamento',
  declined: 'Pagamento recusado. Pode tentar outra vez ou pagar na caixa.',
  done: 'Concluir',
  menuChanged: (total: string) => `O menu mudou: o total é agora ${total}.`,
  confirm: 'Confirmar',
  unavailableTitle: 'Temporariamente indisponível',
  unavailable: 'Temporariamente indisponível. Peça na caixa, por favor.',
} as const;

type Dictionary = {
  [K in keyof typeof pt]: (typeof pt)[K] extends string ? string : (typeof pt)[K];
};

const en: Dictionary = {
  allergens: 'Allergens',
  chooseOne: '(choose 1)',
  chooseRange: (min, max) => `(choose ${min} to ${max})`,
  optionalUpTo: (max) => `(optional, up to ${max})`,
  quantity: 'Quantity',
  notes: 'Notes for the kitchen (optional)',
  total: 'Total',
  missing: 'Still to choose',
  close: 'Close',
  add: 'Add',
  soldOut: 'Sold out',
  welcome: 'Welcome',
  eatIn: 'Eat in',
  takeAway: 'Take away',
  howToEat: 'How would you like your order?',
  yourOrder: 'Your order',
  emptyCart: 'Tap a product to add it.',
  remove: 'Remove',
  less: 'One less',
  more: 'One more',
  vatIncluded: '(VAT included)',
  payHere: 'Pay here by card',
  payAtCounter: 'Pay at the counter',
  startOver: 'Start over',
  stillThere: 'Are you still there?',
  stillThereHint: 'If there is no answer, the order will be cleared shortly.',
  continueOrder: 'Continue my order',
  yourNumber: 'Your number',
  goToCounter: 'Please pay at the counter. Then watch for your number on the screen.',
  paidWatchBoard: 'Payment accepted. Watch for your number on the screen.',
  terminal: 'Payment terminal (simulated)',
  approve: 'Tap your card',
  decline: 'Cancel payment',
  declined: 'Payment declined. You can try again or pay at the counter.',
  done: 'Done',
  menuChanged: (total) => `The menu changed: the total is now ${total}.`,
  confirm: 'Confirm',
  unavailableTitle: 'Temporarily unavailable',
  unavailable: 'Temporarily unavailable. Please order at the counter.',
};

export type Lang = 'pt' | 'en';
export const DICTIONARIES: Record<Lang, Dictionary> = { pt, en };
export type Texts = Dictionary;

const ALLERGEN_EN: Record<Allergen, string> = {
  gluten: 'Gluten',
  crustaceans: 'Crustaceans',
  eggs: 'Eggs',
  fish: 'Fish',
  peanuts: 'Peanuts',
  soybeans: 'Soy',
  milk: 'Milk',
  nuts: 'Tree nuts',
  celery: 'Celery',
  mustard: 'Mustard',
  sesame: 'Sesame',
  sulphites: 'Sulphites',
  lupin: 'Lupin',
  molluscs: 'Molluscs',
};

export function allergenLabel(allergen: Allergen, lang: Lang): string {
  return lang === 'en' ? ALLERGEN_EN[allergen] : ALLERGEN_LABEL[allergen];
}
