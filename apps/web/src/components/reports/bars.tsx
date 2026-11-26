import { useId } from 'react';

/**
 * Um gráfico de barras estático: só uma imagem dos números. O gráfico está escondido
 * dos leitores de ecrã (aria-hidden) e os MESMOS números estão numa tabela logo abaixo,
 * num <details> nativo. Nada é interativo: não há teclado nem ARIA para gerir à mão.
 */
export function Bars({
  title,
  rows,
  labelHeading,
  valueLabel,
}: {
  title: string;
  rows: { label: string; value: number; display: string }[];
  /** O cabeçalho da primeira coluna da tabela (ex.: "Hora", "Dia"). */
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
            // A altura é um dado (a proporção do valor), não um tamanho de design.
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
