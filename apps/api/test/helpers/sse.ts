import { expect } from 'vitest';

/**
 * Um cliente SSE mínimo para os testes: lê o fluxo com `fetch` e junta os eventos.
 * (O `inject` do Fastify não serve aqui: a resposta nunca acaba.)
 */
export interface TestStream {
  status: number;
  events: { type: string; payload: Record<string, unknown> }[];
  /** O texto em bruto recebido, para verificar o que NÃO pode lá estar. */
  raw: () => string;
  waitFor(
    predicate: (event: { type: string; payload: Record<string, unknown> }) => boolean,
  ): Promise<void>;
  close(): void;
}

export async function openStream(
  url: string,
  headers: Record<string, string> = {},
): Promise<TestStream> {
  const controller = new AbortController();
  const res = await fetch(url, { headers, signal: controller.signal });
  const events: TestStream['events'] = [];
  let raw = '';
  if (res.status === 200 && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    void (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          const text = decoder.decode(value, { stream: true });
          raw += text;
          buffer += text;
          let end = buffer.indexOf('\n\n');
          while (end !== -1) {
            const block = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            for (const line of block.split('\n')) {
              if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)));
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
    raw: () => raw,
    waitFor: (predicate) => expect.poll(() => events.some(predicate), { timeout: 3000 }).toBe(true),
    close: () => controller.abort(),
  };
}
