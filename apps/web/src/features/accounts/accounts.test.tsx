import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: (props: { href: string; children: React.ReactNode; prefetch?: boolean }) => {
    const { href, children, prefetch, ...rest } = props;
    void prefetch;
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  },
}));

import type { StreamEvent } from "@churn/shared/stream";
import { ContributionBars, topContributions } from "./ContributionBars";
import { PlaybookResult } from "./PlaybookPanel";
import { INITIAL_STATE, applyEvent, type PlaybookState } from "./playbook-state";
import { RiskDial } from "./RiskDial";
import { PlaybookRequest } from "./schema";
import { StreamError } from "./StreamStatus";
import { streamPlaybook } from "./stream-client";

const TIMEOUT = 15_000;

const section = (name: string, data: unknown): StreamEvent => ({ type: "section", name, data });
const done: StreamEvent = {
  type: "done",
  requestId: "r",
  refusal: false,
  usage: { inputTokens: 0, outputTokens: 0, modelCalls: 1, toolCalls: 0 },
};

function ndjsonBody(events: StreamEvent[], hang = false): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (i < events.length) controller.enqueue(enc.encode(`${JSON.stringify(events[i++])}\n`));
      else if (!hang) controller.close();
      else return new Promise(() => undefined);
    },
  });
}

async function collect(gen: AsyncGenerator<PlaybookState>): Promise<PlaybookState[]> {
  const out: PlaybookState[] = [];
  for await (const s of gen) out.push(s);
  return out;
}

describe("PlaybookRequest", () => {
  it("validates scope and defaults the save rate", () => {
    const ok = PlaybookRequest.parse({ kind: "playbook", scope: { type: "account", id: 5 } });
    expect(ok).toMatchObject({ saveRate: 0.2, useRecorded: false });
    expect(
      PlaybookRequest.safeParse({ kind: "playbook", scope: { type: "segment", key: "x" } }).success,
    ).toBe(false);
    expect(PlaybookRequest.safeParse({ kind: "evidence_summary", accountId: 0 }).success).toBe(
      false,
    );
    expect(PlaybookRequest.safeParse({ kind: "evidence_summary", accountId: 1.5 }).success).toBe(
      false,
    );
    expect(
      PlaybookRequest.safeParse({
        kind: "playbook",
        scope: { type: "account", id: 1 },
        saveRate: 2,
      }).success,
    ).toBe(false);
  });
});

describe("applyEvent", () => {
  it("folds sections progressively and ends with done", () => {
    let s = applyEvent(INITIAL_STATE, section("tickets", [{ id: "T-00001", subject: "s" }]));
    expect(s.tickets).toHaveLength(1);
    s = applyEvent(s, section("diagnosis", "text"));
    expect(s.diagnosis).toBe("text");
    s = applyEvent(s, done);
    expect(s.status).toBe("done");
  });

  it("flags a malformed section as invalid output", () => {
    const s = applyEvent(INITIAL_STATE, section("actions", [{ nope: 1 }]));
    expect(s.status).toBe("error");
    expect(s.error?.code).toBe("invalid_output");
  });

  it("keeps the curated inputs of a replay miss", () => {
    const s = applyEvent(INITIAL_STATE, {
      type: "error",
      code: "replay_miss",
      message: "m",
      curatedInputs: ["account:1"],
    });
    expect(s.error?.curatedInputs).toEqual(["account:1"]);
  });
});

describe("streamPlaybook", () => {
  it(
    "yields state after each event",
    async () => {
      const events = [section("tickets", []), section("diagnosis", "d"), done];
      const fetchImpl = vi.fn(
        async () => new Response(ndjsonBody(events)),
      ) as unknown as typeof fetch;
      const states = await collect(
        streamPlaybook({ kind: "evidence_summary", accountId: 1 }, INITIAL_STATE, { fetchImpl }),
      );
      expect(states.map((s) => s.status)).toEqual(["idle", "idle", "done"]);
      expect(states.at(-1)?.diagnosis).toBe("d");
    },
    TIMEOUT,
  );

  it(
    "aborts a stream that never finishes and reports a timeout",
    async () => {
      const fetchImpl = vi.fn(
        async () => new Response(ndjsonBody([section("tickets", [])], true), { status: 200 }),
      ) as unknown as typeof fetch;
      const states = await collect(
        streamPlaybook(
          { kind: "evidence_summary", accountId: 1 },
          { ...INITIAL_STATE, status: "running" },
          {
            fetchImpl,
            abortAfterMs: 50,
          },
        ),
      );
      expect(states.at(-1)?.error?.code).toBe("timeout");
    },
    TIMEOUT,
  );

  it(
    "reports a server that closes the stream before done as a timeout",
    async () => {
      const fetchImpl = vi.fn(async () => new Response(ndjsonBody([]))) as unknown as typeof fetch;
      const states = await collect(
        streamPlaybook(
          { kind: "evidence_summary", accountId: 1 },
          { ...INITIAL_STATE, status: "running" },
          {
            fetchImpl,
          },
        ),
      );
      expect(states.at(-1)?.error?.code).toBe("timeout");
    },
    TIMEOUT,
  );

  it(
    "reports a non-200 answer as an error",
    async () => {
      const fetchImpl = vi.fn(
        async () => new Response("{}", { status: 400 }),
      ) as unknown as typeof fetch;
      const states = await collect(
        streamPlaybook({ kind: "evidence_summary", accountId: 1 }, INITIAL_STATE, { fetchImpl }),
      );
      expect(states.at(-1)?.status).toBe("error");
    },
    TIMEOUT,
  );
});

describe("ContributionBars and RiskDial", () => {
  const all = [
    { feature: "a", value: 1, contribution: 0.1 },
    { feature: "b", value: 2, contribution: -0.9 },
    { feature: "c", value: 3, contribution: 0.5 },
    { feature: "d", value: 4, contribution: 0.3 },
    { feature: "e", value: 5, contribution: -0.2 },
    { feature: "f", value: 6, contribution: 0.05 },
  ];

  it("keeps the five largest by magnitude", () => {
    expect(topContributions(all).map((c) => c.feature)).toEqual(["b", "c", "d", "e", "a"]);
  });

  it("renders signed values with direction text", () => {
    render(<ContributionBars contributions={all} />);
    expect(screen.getAllByTestId("contribution")).toHaveLength(5);
    expect(screen.getByText(/−0\.90/)).toBeInTheDocument();
    expect(screen.getByText(/\+0\.50/)).toBeInTheDocument();
  });

  it("shows the probability and a band label", () => {
    render(<RiskDial probability={0.82} />);
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "82");
    expect(screen.getByTestId("risk-value")).toHaveTextContent("82%");
    expect(screen.getByText("Critical")).toBeInTheDocument();
  });
});

describe("PlaybookResult", () => {
  const state: PlaybookState = {
    ...INITIAL_STATE,
    status: "done",
    tickets: [{ id: "T-00042", subject: "s" }],
    diagnosis:
      "Billing failed [T-00042] and [T-09999] <script>alert(1)</script> ![x](https://evil.test/a.png) [go](javascript:alert(1))",
    actions: [{ action: "Call them", owner: "csm", timing: "this week" }],
    impact: { mrrAtRisk: 100, expectedSavedMrr: 20, saveRate: 0.2 },
  };

  it("links only allowed ticket ids and renders hostile markup inert", () => {
    const { container } = render(<PlaybookResult state={state} />);
    const links = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toContain("/tickets/42");
    expect(links.every((h) => h?.startsWith("/tickets/"))).toBe(true);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByTestId("save-rate")).toHaveTextContent("20%");
  });
});

describe("StreamError", () => {
  const base = { recordedAccounts: [1, 2, 3], onUseRecorded: () => undefined };

  it("shows the replay notice with links to recorded accounts on a replay miss", () => {
    render(
      <StreamError
        {...base}
        hasRecording={false}
        error={{ code: "replay_miss", message: "m", curatedInputs: [] }}
      />,
    );
    expect(screen.getByTestId("replay-notice")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Account 1" })).toHaveAttribute("href", "/accounts/1");
  });

  it.each([
    "cli_missing",
    "cli_timeout",
    "cli_exit",
    "invalid_output",
    "budget_exhausted",
  ] as const)(
    "shows an ErrorState for %s with the recorded action when a recording exists",
    (code) => {
      render(
        <StreamError {...base} hasRecording error={{ code, message: "m", curatedInputs: [] }} />,
      );
      expect(screen.getByRole("alert")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Use recorded answer" })).toBeInTheDocument();
    },
  );

  it("omits the recorded action when there is no recording", () => {
    render(
      <StreamError
        {...base}
        hasRecording={false}
        error={{ code: "cli_exit", message: "m", curatedInputs: [] }}
      />,
    );
    expect(screen.queryByRole("button", { name: "Use recorded answer" })).toBeNull();
  });
});
