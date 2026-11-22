import type { Allergen } from '@comanda/contract';

/** Cêntimos → "6,50 €". O valor vem sempre do servidor; aqui só se formata. */
export function formatMoney(cents: number, currency: string): string {
  return new Intl.NumberFormat('pt-PT', { style: 'currency', currency }).format(cents / 100);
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
