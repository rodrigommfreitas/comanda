/**
 * The business date of an instant, in the STORE time zone ("2026-11-22"). Daily numbers
 * restart here: a store in Lisbon and another in the Azores change day at different hours.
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
 * The number the customer hears called: store prefix + 3 digits (A-001…A-999).
 * After 999 it moves to the next letter (B-001), and after Z it goes back to A.
 */
export function formatOrderNumber(prefix: string, sequence: number): string {
  const block = Math.floor((sequence - 1) / 999);
  const letter = String.fromCharCode(((prefix.charCodeAt(0) - 65 + block) % 26) + 65);
  const n = ((sequence - 1) % 999) + 1;
  return `${letter}-${String(n).padStart(3, '0')}`;
}
