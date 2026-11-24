import type { Allergen } from '@comanda/contract';

/** Cêntimos → "6,50 €". O valor vem sempre do servidor; aqui só se formata. */
export function formatMoney(cents: number, currency: string): string {
  return new Intl.NumberFormat('pt-PT', { style: 'currency', currency }).format(cents / 100);
}

/**
 * O que o gestor escreve num campo de preço ("6,50", "6.5", "6") → cêntimos inteiros.
 * Vazio → undefined (sem preço nesta tabela); inválido → null. Sem vírgula flutuante:
 * "0,10" é 10 cêntimos, e não 0.1 × 100 = 10.000000000000002.
 */
export function parseEuros(text: string): number | null | undefined {
  const value = text.trim();
  if (value === '') return undefined;
  const match = /^(\d{1,5})(?:[.,](\d{1,2}))?$/.exec(value);
  if (!match) return null;
  const [, euros = '0', cents = ''] = match;
  return Number(euros) * 100 + Number(cents.padEnd(2, '0'));
}

/** Cêntimos → "6,50" (para pôr num campo de texto). */
export function centsToInput(cents: number | undefined): string {
  return cents === undefined ? '' : (cents / 100).toFixed(2).replace('.', ',');
}

export const ALLERGEN_LABEL: Record<Allergen, string> = {
  gluten: 'Glúten',
  crustaceans: 'Crustáceos',
  eggs: 'Ovos',
  fish: 'Peixe',
  peanuts: 'Amendoins',
  soybeans: 'Soja',
  milk: 'Leite',
  nuts: 'Frutos de casca rija',
  celery: 'Aipo',
  mustard: 'Mostarda',
  sesame: 'Sésamo',
  sulphites: 'Sulfitos',
  lupin: 'Tremoço',
  molluscs: 'Moluscos',
};
