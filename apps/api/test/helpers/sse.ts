import { expect } from 'vitest';

/**
 * A minimal SSE client for tests: reads the stream with `fetch` and collects the events.
 * (Fastify's `inject` does not work here: the response never ends.)
 */
export interface TestStream {
  status: number;
  events: { type: string; payload: Record<string, unknown> }[];
  /** Each event's `id:`, in the same order (undefined when the event has none). */
  ids: (string | undefined)[];
  /** The raw text received, to check what must NOT be there. */
  raw: () => string;
  waitFor(
    predicate: (event: { type: string; payload: Record<string, unknown> }) => boolean,
  ): Promise<void>;
  /** The server closed the stream (e.g. revoked, removed, session ended). */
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
        // aborted by the test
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
