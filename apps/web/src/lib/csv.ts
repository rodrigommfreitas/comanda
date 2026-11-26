/**
 * CSV para abrir no Excel em português: separador `;` (a vírgula é a casa decimal),
 * aspas à volta dos textos com `;`, aspas ou mudanças de linha, e o BOM do UTF-8 no
 * início (sem ele, o Excel lê "Hambúrgueres" como "HambÃºrgueres").
 */
export function toCsv(rows: (string | number)[][]): string {
  const cell = (value: string | number) => {
    const text = String(value);
    return /[;"\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return `\uFEFF${rows.map((row) => row.map(cell).join(';')).join('\r\n')}\r\n`;
}

/** Euros com vírgula decimal e sem símbolo, para as folhas de cálculo ("12,50"). */
export const euros = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

/** Descarrega um texto como ficheiro (sem passar pelo servidor). */
export function download(filename: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
