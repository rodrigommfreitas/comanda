import { useId } from 'react';

/**
 * A static bar chart: only a picture of the numbers. The chart is hidden from screen
 * readers (aria-hidden) and the SAME numbers are in a table right below, in a native
 * <details>. Nothing is interactive: there is no keyboard or ARIA to manage by hand.
 */
export function Bars({
  title,
  rows,
  labelHeading,
  valueLabel,
}: {
  title: string;
  rows: { label: string; value: number; display: string }[];
  /** The header of the table's first column (e.g. "Hora", "Dia"). */
  labelHeading: string;
  valueLabel: string;
}) {
  const id = useId();
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <figure aria-labelledby={id} className="flex flex-col gap-2">
      <figcaption id={id} className="font-medium">
        {title}
      </figcaption>
      <div aria-hidden="true" className="flex h-40 items-end gap-px border-b border-border">
        {rows.map((r) => (
          <div
            key={r.label}
            title={`${r.label}: ${r.display}`}
            className="flex-1 rounded-t-sm bg-primary/80"
            // The height is data (the value's proportion), not a design size.
            style={{ height: `${(r.value / max) * 100}%` }}
          />
        ))}
      </div>
      <div aria-hidden="true" className="flex gap-px text-[10px] text-muted-foreground">
        {rows.map((r, i) => (
          <span key={r.label} className="flex-1 text-center">
            {rows.length <= 12 || i % Math.ceil(rows.length / 12) === 0 ? r.label : ''}
          </span>
        ))}
      </div>
      <details>
        <summary className="cursor-pointer text-sm text-primary">Ver os números</summary>
        <table className="mt-2 text-sm">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr>
              <th scope="col" className="pr-6 text-left">
                {labelHeading}
              </th>
              <th scope="col" className="text-right">
                {valueLabel}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row" className="pr-6 text-left font-normal">
                  {r.label}
                </th>
                <td className="text-right tabular-nums">{r.display}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
