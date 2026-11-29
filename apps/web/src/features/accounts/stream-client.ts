import { StreamEvent } from "@churn/shared/stream";
import { readNdjson } from "@/lib/ndjson";
import { applyEvent, type PlaybookState } from "./playbook-state";
import { CLIENT_ABORT_MS, type PlaybookRequestInput } from "./schema";

type Options = {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  abortAfterMs?: number;
};

/**
 * POSTs to `/api/playbook` and yields the panel state after every event. Never hangs: the request
 * is aborted after `abortAfterMs` (just past the server deadline) and reported as a timeout.
 */
export async function* streamPlaybook(
  body: PlaybookRequestInput,
  state: PlaybookState,
  { signal, fetchImpl = fetch, abortAfterMs = CLIENT_ABORT_MS }: Options = {},
): AsyncGenerator<PlaybookState> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, abortAfterMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort);

  let current = state;
  const fail = (code: "timeout" | "network" | "internal_error", message: string) => {
    current = { ...current, status: "error", error: { code, message, curatedInputs: [] } };
    return current;
  };
  try {
    const res = await fetchImpl("/api/playbook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      yield fail("network", `The server answered ${res.status}.`);
      return;
    }
    for await (const event of readNdjson(res.body, StreamEvent, { signal: controller.signal })) {
      current = applyEvent(current, event);
      yield current;
    }
    if (signal?.aborted) return;
    if (timedOut) {
      yield fail("timeout", "The request took too long and was stopped.");
    } else if (current.status === "running") {
      // The server closed the stream at its deadline before sending `done`.
      yield fail("timeout", "The request took too long and was stopped.");
    }
  } catch (err) {
    if (signal?.aborted) return;
    if (timedOut) yield fail("timeout", "The request took too long and was stopped.");
    else if (err instanceof Error && err.name === "NdjsonParseError")
      yield fail("internal_error", "The response was malformed.");
    else yield fail("network", "The request failed.");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}
