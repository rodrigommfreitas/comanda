/**
 * CSV to open in Excel in Portuguese: `;` separator (the comma is the decimal mark),
 * quotes around texts with `;`, quotes or line breaks, and the UTF-8 BOM at the start
 * (without it, Excel reads "Hambúrgueres" as "HambÃºrgueres").
 */
export function toCsv(rows: (string | number)[][]): string {
  const cell = (value: string | number) => {
    const text = String(value);
    return /[;"\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return `\uFEFF${rows.map((row) => row.map(cell).join(';')).join('\r\n')}\r\n`;
}

/** Euros with a decimal comma and no symbol, for spreadsheets ("12,50"). */
export const euros = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

/** Downloads a text as a file (without going through the server). */
export function download(filename: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
