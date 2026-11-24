import { expect } from 'vitest';

/**
 * Um cliente SSE mínimo para os testes: lê o fluxo com `fetch` e junta os eventos.
 * (O `inject` do Fastify não serve aqui: a resposta nunca acaba.)
 */
export interface TestStream {
  status: number;
  events: { type: string; payload: Record<string, unknown> }[];
  /** O `id:` de cada evento, pela mesma ordem (undefined quando o evento não o tem). */
  ids: (string | undefined)[];
  /** O texto em bruto recebido, para verificar o que NÃO pode lá estar. */
  raw: () => string;
  waitFor(
    predicate: (event: { type: string; payload: Record<string, unknown> }) => boolean,
  ): Promise<void>;
  /** O servidor fechou o fluxo (ex.: revogado, removido, sessão terminada). */
  ended(): boolean;
  close(): void;
}

export async function openStream(
  url: string,
  headers: Record<string, string> = {},
): Promise<TestStream> {
  const controller = new AbortController();
  const res = await fetch(url, { headers, signal: controller.signal });
  const events: TestStream['events'] = [];
  const ids: TestStream['ids'] = [];
  let raw = '';
  let ended = false;
  if (res.status === 200 && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    void (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) {
            ended = true;
            return;
          }
          const text = decoder.decode(value, { stream: true });
          raw += text;
          buffer += text;
          let end = buffer.indexOf('\n\n');
          while (end !== -1) {
            const block = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            let id: string | undefined;
            for (const line of block.split('\n')) {
              if (line.startsWith('id: ')) id = line.slice(4);
              if (line.startsWith('data: ')) {
                events.push(JSON.parse(line.slice(6)));
                ids.push(id);
              }
            }
            end = buffer.indexOf('\n\n');
          }
        }
      } catch {
        // abortado pelo teste
      }
    })();
  } else {
    raw = await res.text();
  }
  return {
    status: res.status,
    events,
    ids,
    raw: () => raw,
    waitFor: (predicate) => expect.poll(() => events.some(predicate), { timeout: 3000 }).toBe(true),
    ended: () => ended,
    close: () => controller.abort(),
  };
}
