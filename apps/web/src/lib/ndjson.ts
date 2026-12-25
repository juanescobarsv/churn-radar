import type { z } from "zod";

// Newline-delimited JSON over fetch: the server writes one event per line, the client validates
// every line with a Zod schema before it reaches the UI.

export type NdjsonOptions<T = unknown> = {
  /** Hard stop for the whole stream. When it fires the iterator is closed and the stream ends. */
  deadlineMs: number;
  /** The last event to send when the deadline fires, given the last one sent; undefined for none. */
  onDeadline?: (last: T | undefined) => T | undefined;
};

const encoder = new TextEncoder();
const DEADLINE = Symbol("deadline");

/** Streams `events` as `application/x-ndjson`, one JSON object per line. */
export function ndjsonResponse<T>(
  events: AsyncIterable<T> | Iterable<T>,
  { deadlineMs, onDeadline }: NdjsonOptions<T>,
  init: ResponseInit = {},
): Response {
  const iterator: AsyncIterator<T> | Iterator<T> =
    Symbol.asyncIterator in events
      ? (events as AsyncIterable<T>)[Symbol.asyncIterator]()
      : (events as Iterable<T>)[Symbol.iterator]();

  // The deadline timer starts at the first read, so a stream nobody reads never arms one, and
  // `stop` (cancel or deadline) always clears it.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline: Promise<typeof DEADLINE> | undefined;
  const armDeadline = () =>
    (deadline ??= new Promise<typeof DEADLINE>((resolve) => {
      timer = setTimeout(() => resolve(DEADLINE), deadlineMs);
    }));

  // Never await return(): an async generator queues it behind a pending next(), so a hung source
  // would keep the stream open. Fire and forget, swallowing any rejection.
  const stop = () => {
    if (timer) clearTimeout(timer);
    void Promise.resolve()
      .then(() => iterator.return?.())
      .catch(() => undefined);
  };

  let last: T | undefined;
  const write = (controller: ReadableStreamDefaultController<Uint8Array>, event: T) => {
    last = event;
    controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
  };

  const stream = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const next = await Promise.race([Promise.resolve(iterator.next()), armDeadline()]);
          if (next === DEADLINE) {
            const final = onDeadline?.(last);
            if (final !== undefined) write(controller, final);
            controller.close();
            stop();
          } else if (next.done) {
            if (timer) clearTimeout(timer);
            controller.close();
          } else {
            write(controller, next.value);
          }
        } catch (err) {
          if (timer) clearTimeout(timer);
          controller.error(err);
        }
      },
      cancel: stop,
    },
    // Pull only on demand: with the default queue size the stream would read the source eagerly.
    { highWaterMark: 0 },
  );

  const headers = new Headers(init.headers);
  headers.set("content-type", "application/x-ndjson; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(stream, { ...init, headers });
}

export class NdjsonParseError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
    this.name = "NdjsonParseError";
  }
}

/**
 * Reads an NDJSON body and yields each line validated by `schema`. Stops quietly on abort. A line
 * that is not JSON or fails validation throws `NdjsonParseError`; the raw line is never echoed.
 */
export async function* readNdjson<S extends z.ZodType>(
  body: ReadableStream<Uint8Array> | null,
  schema: S,
  opts: { signal?: AbortSignal } = {},
): AsyncGenerator<z.infer<S>> {
  if (!body) return;
  const { signal } = opts;
  const reader = body.getReader();
  const onAbort = () => void reader.cancel().catch(() => undefined);
  signal?.addEventListener("abort", onAbort);
  const decoder = new TextDecoder();
  let buffer = "";
  let lineNo = 0;

  const parse = (raw: string): z.infer<S> => {
    lineNo += 1;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new NdjsonParseError("line is not valid JSON", lineNo);
    }
    const result = schema.safeParse(json);
    if (!result.success) throw new NdjsonParseError("line failed schema validation", lineNo);
    return result.data;
  };

  try {
    while (!signal?.aborted) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (err) {
        if (signal?.aborted) return;
        throw err;
      }
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) yield parse(line);
        if (signal?.aborted) return;
      }
    }
    if (signal?.aborted) return;
    buffer += decoder.decode();
    if (buffer.trim()) yield parse(buffer.trim());
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await reader.cancel().catch(() => undefined);
  }
}
