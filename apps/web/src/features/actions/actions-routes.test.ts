import { ActionError } from "@churn/ai/actions/service";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { svc, listActions, getActionDetail, state } = vi.hoisted(() => ({
  svc: { approve: vi.fn(), edit: vi.fn(), reject: vi.fn(), propose: vi.fn() },
  listActions: vi.fn(),
  getActionDetail: vi.fn(),
  state: { script: [] as string[] },
}));

const REPLIES = [
  { subject: "Checking in", body: "We would like to help with your renewal." },
  { percent: 10, months: 3 },
  { channel: "csm-escalations", summary: "Renewal quote objection.", severity: "high" },
];

vi.mock("./server", async () => {
  const { createFakeProvider } = await import("@churn/ai/llm/providers/fake");
  const actual = await vi.importActual<typeof import("./server")>("./server");
  return {
    getActionService: () => svc,
    getProposalLlm: () => createFakeProvider(state.script),
    loadProposalContext: async (id: number) =>
      id === 1
        ? {
            accountId: 1,
            segment: "smb",
            plan: "growth",
            probability: 0.7,
            contact: "ops@acme-co.example",
            features: [],
            tickets: [],
          }
        : undefined,
    proposeForAccount: actual.proposeForAccount,
    utcDay: () => "2026-01-02",
    listActions,
    getActionDetail,
  };
});

import { GET as list } from "../../app/api/actions/route";
import { GET as detail } from "../../app/api/actions/[id]/route";
import { POST as approve } from "../../app/api/actions/[id]/approve/route";
import { POST as edit } from "../../app/api/actions/[id]/edit/route";
import { POST as reject } from "../../app/api/actions/[id]/reject/route";
import { POST as propose } from "../../app/api/actions/propose/route";

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://app.test/api/actions/x", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { host: "app.test", ...headers },
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const HUMAN = "human:reviewer";

beforeEach(() => {
  vi.clearAllMocks();
  state.script = REPLIES.map((r) => JSON.stringify(r));
});

describe("decide routes require a human actor", () => {
  for (const actor of ["agent", "system", "reviewer", "human:", "human: x"]) {
    it(`rejects actor "${actor}" on approve, edit and reject with 400`, async () => {
      expect((await approve(post({ actor }), ctx("3"))).status).toBe(400);
      expect((await edit(post({ actor, payload: {} }), ctx("3"))).status).toBe(400);
      expect((await reject(post({ actor, reason: "no" }), ctx("3"))).status).toBe(400);
    });
  }
  it("never reaches the service for a non-human actor", async () => {
    await approve(post({ actor: "agent" }), ctx("3"));
    expect(svc.approve).not.toHaveBeenCalled();
  });
});

describe("boundary checks", () => {
  it("rejects a cross-origin request with 403", async () => {
    const res = await approve(post({ actor: HUMAN }, { origin: "http://evil.test" }), ctx("3"));
    expect(res.status).toBe(403);
    expect(svc.approve).not.toHaveBeenCalled();
  });
  it("rejects a bad id, non-JSON and an oversized body", async () => {
    expect((await approve(post({ actor: HUMAN }), ctx("abc"))).status).toBe(400);
    expect((await approve(post("{nope"), ctx("3"))).status).toBe(400);
    expect((await approve(post(" ".repeat(9_000)), ctx("3"))).status).toBe(413);
  });
  it("requires a reason to reject", async () => {
    expect((await reject(post({ actor: HUMAN, reason: "  " }), ctx("3"))).status).toBe(400);
  });
});

describe("decisions", () => {
  it("approves with the human actor", async () => {
    svc.approve.mockResolvedValue({ id: 3, status: "executed" });
    const res = await approve(post({ actor: HUMAN }), ctx("3"));
    expect(res.status).toBe(200);
    expect(svc.approve).toHaveBeenCalledWith(3, HUMAN);
    expect(await res.json()).toMatchObject({ action: { status: "executed" } });
  });
  it("passes an edit through with its reason", async () => {
    svc.edit.mockResolvedValue({ id: 3, status: "proposed" });
    const res = await edit(
      post({ actor: HUMAN, payload: { percent: 5 }, reason: "too high" }),
      ctx("3"),
    );
    expect(res.status).toBe(200);
    expect(svc.edit).toHaveBeenCalledWith(3, { percent: 5 }, HUMAN, "too high");
  });
  it("rejects with a reason", async () => {
    svc.reject.mockResolvedValue({ id: 3, status: "rejected" });
    const res = await reject(post({ actor: HUMAN, reason: "not now" }), ctx("3"));
    expect(res.status).toBe(200);
    expect(svc.reject).toHaveBeenCalledWith(3, HUMAN, "not now");
  });
});

describe("service errors map to statuses", () => {
  it.each([
    ["not_found", 404],
    ["illegal_transition", 409],
    ["invalid_payload", 400],
    ["policy_violation", 422],
  ] as const)("%s -> %i", async (code, status) => {
    svc.approve.mockRejectedValue(
      new ActionError(code, "nope", [{ code: "daily_cap_reached", message: "cap" }]),
    );
    const res = await approve(post({ actor: HUMAN }), ctx("3"));
    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject({ code });
  });
  it("hides an unexpected error behind a 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    svc.approve.mockRejectedValue(new Error("internal detail that must not leak"));
    const res = await approve(post({ actor: HUMAN }), ctx("3"));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("must not leak");
  });
});

describe("propose", () => {
  it("files the model drafts as agent with a per-day idempotency key", async () => {
    let n = 0;
    svc.propose.mockImplementation(async (i: { kind: string }) => ({
      action: { id: ++n, kind: i.kind },
      created: true,
    }));
    const res = await propose(post({ accountId: 1 }));
    expect(res.status).toBe(200);
    const kinds = (await res.json()).outcomes.map((o: { kind: string }) => o.kind);
    expect(kinds).toEqual(["email", "discount", "alert"]);
    expect(svc.propose).toHaveBeenCalledTimes(3);
    expect(svc.propose.mock.calls[0]?.[0]).toMatchObject({
      accountId: 1,
      kind: "email",
      proposedBy: "agent",
      idempotencyKey: "ui:2026-01-02:draft_retention_email:1",
      payload: { to_contact: "ops@acme-co.example", subject: "Checking in" },
    });
  });
  it("reports a policy refusal per draft and keeps going", async () => {
    svc.propose
      .mockRejectedValueOnce(
        new ActionError("policy_violation", "daily cap", [
          { code: "daily_cap_reached", message: "cap" },
        ]),
      )
      .mockResolvedValue({ action: { id: 9 }, created: false });
    const outcomes = (await (await propose(post({ accountId: 1 }))).json()).outcomes;
    expect(outcomes.map((o: { status: string }) => o.status)).toEqual([
      "refused",
      "existing",
      "existing",
    ]);
  });
  it("404s an unknown account and 400s a bad body", async () => {
    expect((await propose(post({ accountId: 2 }))).status).toBe(404);
    expect((await propose(post({ accountId: "x" }))).status).toBe(400);
  });
  it("reports a draft the model got wrong as failed and files the rest", async () => {
    state.script = ["not json", "still not json", ...state.script.slice(1)];
    let n = 0;
    svc.propose.mockImplementation(async () => ({ action: { id: ++n }, created: true }));
    const outcomes = (await (await propose(post({ accountId: 1 }))).json()).outcomes;
    expect(outcomes.map((o: { status: string }) => o.status)).toEqual([
      "failed",
      "created",
      "created",
    ]);
    expect(svc.propose).toHaveBeenCalledTimes(2);
  });
});

describe("listing", () => {
  it("validates the status filter", async () => {
    listActions.mockResolvedValue([]);
    expect((await list(new Request("http://app.test/api/actions?status=bogus"))).status).toBe(400);
    expect((await list(new Request("http://app.test/api/actions?status=proposed"))).status).toBe(
      200,
    );
    expect(listActions).toHaveBeenCalledWith({ status: "proposed", accountId: undefined });
  });
  it("404s a missing action detail", async () => {
    getActionDetail.mockResolvedValue(undefined);
    expect((await detail(new Request("http://app.test/api/actions/5"), ctx("5"))).status).toBe(404);
  });
});
