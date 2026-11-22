/**
 * O dia de negócio de um instante, no fuso da LOJA ("2026-11-22"). Os números do dia
 * recomeçam aqui: uma loja em Lisboa e outra nos Açores mudam de dia a horas diferentes.
 */
export function businessDate(at: Date, timeZone: string): string {
  // en-CA formata como AAAA-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/**
 * O número que o cliente ouve chamar: prefixo da loja + 3 dígitos (A-001…A-999).
 * Depois do 999 passa à letra seguinte (B-001), e depois do Z volta ao A.
 */
export function formatOrderNumber(prefix: string, sequence: number): string {
  const block = Math.floor((sequence - 1) / 999);
  const letter = String.fromCharCode(((prefix.charCodeAt(0) - 65 + block) % 26) + 65);
  const n = ((sequence - 1) % 999) + 1;
  return `${letter}-${String(n).padStart(3, '0')}`;
}
