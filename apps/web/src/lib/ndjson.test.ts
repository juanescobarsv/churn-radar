import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { NdjsonParseError, ndjsonResponse, readNdjson } from "./ndjson";

const Event = z.object({ type: z.literal("n"), n: z.number() });

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const v of it) out.push(v);
  return out;
}

async function* numbers(count: number) {
  for (let n = 0; n < count; n++) yield { type: "n" as const, n };
}

describe("ndjson", () => {
  afterEach(() => void vi.useRealTimers());

  it("round-trips events through a Response", async () => {
    const res = ndjsonResponse(numbers(3), { deadlineMs: 10_000 });
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    const events = await collect(readNdjson(res.body, Event));
    expect(events.map((e) => e.n)).toEqual([0, 1, 2]);
  }, 15_000);

  it("accepts a plain iterable", async () => {
    const res = ndjsonResponse([{ type: "n", n: 7 }], { deadlineMs: 10_000 });
    expect(await collect(readNdjson(res.body, Event))).toEqual([{ type: "n", n: 7 }]);
  }, 15_000);

  it("reassembles lines split across chunks", async () => {
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode('{"type":"n",'));
        c.enqueue(enc.encode('"n":1}\n{"type":"n","n":2}'));
        c.close();
      },
    });
    expect((await collect(readNdjson(body, Event))).map((e) => e.n)).toEqual([1, 2]);
  });

  it("rejects a line that fails the schema without echoing it", async () => {
    const body = new Response('{"type":"n","n":"leaky-value"}\n').body;
    const err = await collect(readNdjson(body, Event)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NdjsonParseError);
    expect((err as Error).message).not.toContain("leaky-value");
  });

  it("rejects a line that is not JSON", async () => {
    const body = new Response("not json\n").body;
    await expect(collect(readNdjson(body, Event))).rejects.toBeInstanceOf(NdjsonParseError);
  });

  it("stops reading on abort and closes the source", async () => {
    let closed = false;
    async function* forever() {
      try {
        for (let n = 1; ; n++) {
          yield { type: "n" as const, n };
          await new Promise((r) => setTimeout(r, 5));
        }
      } finally {
        closed = true;
      }
    }
    const res = ndjsonResponse(forever(), { deadlineMs: 60_000 });
    const ctl = new AbortController();
    const seen: number[] = [];
    for await (const e of readNdjson(res.body, Event, { signal: ctl.signal })) {
      seen.push(e.n);
      if (seen.length === 2) ctl.abort();
    }
    expect(seen).toHaveLength(2);
    await vi.waitFor(() => expect(closed).toBe(true), 10_000);
  }, 15_000);

  it("ends the stream when the deadline passes, and not before", async () => {
    vi.useFakeTimers();
    async function* slow() {
      yield { type: "n" as const, n: 1 };
      await new Promise(() => {});
    }
    const res = ndjsonResponse(slow(), { deadlineMs: 150 });
    const ended = vi.fn();
    const reading = collect(readNdjson(res.body, Event)).then(ended);
    await vi.advanceTimersByTimeAsync(149);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await reading;
    expect(ended).toHaveBeenCalledWith([{ type: "n", n: 1 }]);
  }, 15_000);

  it("cancel closes immediately even when the source never resolves", async () => {
    // The clock is stopped, so the deadline cannot be what closes the stream.
    vi.useFakeTimers();
    async function* hung() {
      yield { type: "n" as const, n: 1 };
      await new Promise(() => {});
    }
    const res = ndjsonResponse(hung(), { deadlineMs: 60_000 });
    const reader = res.body!.getReader();
    await reader.read();
    const pending = reader.read();
    await reader.cancel();
    expect((await pending).done).toBe(true);
  }, 15_000);

  it("errors the stream when the source throws", async () => {
    async function* boom() {
      yield { type: "n" as const, n: 1 };
      throw new Error("source failed");
    }
    const res = ndjsonResponse(boom(), { deadlineMs: 10_000 });
    await expect(collect(readNdjson(res.body, Event))).rejects.toThrow();
  }, 15_000);

  describe("deadline timer", () => {
    it("is not armed when the stream is never read", () => {
      vi.useFakeTimers();
      ndjsonResponse(numbers(3), { deadlineMs: 10_000 });
      expect(vi.getTimerCount()).toBe(0);
    });

    it("is cleared when the stream is cancelled", async () => {
      vi.useFakeTimers();
      const res = ndjsonResponse(numbers(3), { deadlineMs: 10_000 });
      const reader = res.body!.getReader();
      await reader.read();
      expect(vi.getTimerCount()).toBe(1);
      await reader.cancel();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("is cleared when the stream finishes", async () => {
      vi.useFakeTimers();
      const res = ndjsonResponse(numbers(2), { deadlineMs: 10_000 });
      await collect(readNdjson(res.body, Event));
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
