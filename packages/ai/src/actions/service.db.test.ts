import { createOwnerPool } from "@churn/db";
import { resetDb, testDatabaseUrl } from "@churn/db/testing";
import { DEFAULT_ACTION_POLICY } from "@churn/shared/action-policy";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createFakeProviders } from "./fakes.js";
import type { ActionProviders } from "./providers.js";
import { runProviderContract } from "./provider-contract.js";
import { ActionError, createActionService, type ProposeInput } from "./service.js";

let pool: ReturnType<typeof createOwnerPool>;

// Accounts 1..5 are smb, mid_market, enterprise, smb, mid_market with MRR 500, 1000, ... dollars.
async function seedAccounts(): Promise<void> {
  const segs = ["smb", "mid_market", "enterprise", "smb", "mid_market"];
  for (const [i, segment] of segs.entries()) {
    await pool.query(
      `INSERT INTO accounts (id, name, segment, plan, industry, region, seats, mrr_cents, signup_date, csm)
       VALUES ($1, $2, $3, 'growth', 'software', 'na', 10, $4, '2024-01-15', 'Dana')`,
      [i + 1, `Account ${i + 1}`, segment, 50_000 * (i + 1)],
    );
  }
}

/** Fakes that also count calls, so "executes once" is measured at the provider. */
function counting(): { providers: ActionProviders; calls: () => number } {
  const real = createFakeProviders(pool);
  let n = 0;
  return {
    calls: () => n,
    providers: {
      email: { send: (r) => (n++, real.email.send(r)) },
      discount: { createCode: (r) => (n++, real.discount.createCode(r)) },
      alert: { notify: (r) => (n++, real.alert.notify(r)) },
    },
  };
}

const email = {
  subject: "Checking in",
  body: "Hi Pat, we noticed fewer exports lately. Can we help?",
  to_contact: "pat@customer.example",
};
const alert = { channel: "csm", summary: "Usage is falling", severity: "high" };
const discount = { percent: 10, months: 3 };

let key = 0;
const proposal = (over: Partial<ProposeInput> = {}): ProposeInput => ({
  accountId: 2,
  kind: "email",
  payload: email,
  idempotencyKey: `k-${++key}`,
  proposedBy: "agent",
  ...over,
});

const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: unknown) => (e instanceof ActionError ? e.code : "other"),
  );

beforeAll(() => {
  // execute holds one connection while a fake provider uses another, so the pool must exceed the
  // number of concurrent approvals in these tests.
  pool = createOwnerPool(testDatabaseUrl("ai"), 16);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await resetDb(pool);
  await seedAccounts();
});

const mk = () => {
  const c = counting();
  return { ...c, svc: createActionService({ db: pool, providers: c.providers }) };
};

describe("propose", () => {
  it("creates a proposed action and logs it with the actor", async () => {
    const { svc } = mk();
    const { action, created } = await svc.propose(proposal());
    expect(created).toBe(true);
    expect(action.status).toBe("proposed");
    const log = await svc.log(action.id);
    expect(log.map((l) => [l.event, l.actor])).toEqual([["proposed", "agent"]]);
  });

  it("returns the same row for a repeated idempotency key, also in parallel", async () => {
    const { svc } = mk();
    const p = proposal();
    const results = await Promise.all(Array.from({ length: 6 }, () => svc.propose(p)));
    expect(new Set(results.map((r) => r.action.id)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect((await pool.query("SELECT count(*)::int AS n FROM action_log")).rows[0].n).toBe(1);
  });

  it("refuses an invalid payload, an unknown account and a bad actor", async () => {
    const { svc } = mk();
    expect(await code(svc.propose(proposal({ payload: { subject: "x" } })))).toBe(
      "invalid_payload",
    );
    expect(await code(svc.propose(proposal({ accountId: 99 })))).toBe("unknown_account");
    expect(await code(svc.propose(proposal({ proposedBy: "root" })))).toBe("invalid_input");
    expect((await pool.query("SELECT count(*)::int AS n FROM actions")).rows[0].n).toBe(0);
  });

  it("returns typed violations for a policy refusal and writes nothing", async () => {
    const { svc } = mk();
    const err = await svc
      .propose(proposal({ kind: "discount", payload: { percent: 90, months: 12 } }))
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ActionError);
    expect((err as ActionError).code).toBe("policy_violation");
    expect((err as ActionError).violations.map((v) => v.code)).toContain(
      "discount_percent_over_segment_limit",
    );
    expect((await pool.query("SELECT count(*)::int AS n FROM actions")).rows[0].n).toBe(0);
  });

  it("allows one open action per account and kind, and another once it is rejected", async () => {
    const { svc } = mk();
    const first = await svc.propose(proposal({ kind: "alert", payload: alert }));
    const dup = proposal({ kind: "alert", payload: alert });
    await expect(svc.propose(dup)).rejects.toMatchObject({
      code: "policy_violation",
      violations: [{ code: "duplicate_open_action" }],
    });
    expect(await code(svc.propose(proposal({ kind: "email" })))).toBe("ok");
    await svc.reject(first.action.id, "human:Dana", "not now");
    expect(await code(svc.propose(dup))).toBe("ok");
  });

  it("stops at the daily cap", async () => {
    const c = counting();
    const svc = createActionService({
      db: pool,
      providers: c.providers,
      policy: { ...DEFAULT_ACTION_POLICY, dailyCap: 2 },
    });
    expect(await code(svc.propose(proposal({ accountId: 1 })))).toBe("ok");
    expect(await code(svc.propose(proposal({ accountId: 2 })))).toBe("ok");
    await expect(svc.propose(proposal({ accountId: 3 }))).rejects.toMatchObject({
      violations: [{ code: "daily_cap_reached" }],
    });
  });

  it("serializes parallel proposals so the cap holds", async () => {
    const svc = createActionService({
      db: pool,
      providers: counting().providers,
      policy: { ...DEFAULT_ACTION_POLICY, dailyCap: 3 },
    });
    const outcomes = await Promise.all(
      [1, 2, 3, 4, 5].map((accountId) => code(svc.propose(proposal({ accountId })))),
    );
    expect(outcomes.filter((o) => o === "ok")).toHaveLength(3);
  });
});

describe("edit", () => {
  it("re-validates, logs before and after, and keeps the status", async () => {
    const { svc } = mk();
    const { action } = await svc.propose(proposal({ kind: "discount", payload: discount }));
    const edited = await svc.edit(action.id, { percent: 15, months: 2 }, "human:Dana", "tune");
    expect(edited.status).toBe("proposed");
    expect(edited.payload).toEqual({ percent: 15, months: 2 });
    const entry = (await svc.log(action.id)).at(-1);
    expect(entry).toMatchObject({ event: "edited", actor: "human:Dana", reason: "tune" });
    expect(entry?.detail).toEqual({ before: discount, after: { percent: 15, months: 2 } });
  });

  it("refuses an edit that breaks policy or schema and leaves the row unchanged", async () => {
    const { svc } = mk();
    const { action } = await svc.propose(proposal({ kind: "discount", payload: discount }));
    expect(await code(svc.edit(action.id, { percent: 50, months: 3 }, "human:Dana"))).toBe(
      "policy_violation",
    );
    expect(await code(svc.edit(action.id, { percent: "x" }, "human:Dana"))).toBe("invalid_payload");
    expect((await svc.get(action.id))?.payload).toEqual(discount);
    expect(await svc.log(action.id)).toHaveLength(1);
  });

  it("is refused once the action is approved or rejected", async () => {
    const { svc } = mk();
    const a = (await svc.propose(proposal())).action;
    await svc.approve(a.id, "human:Dana");
    expect(await code(svc.edit(a.id, email, "human:Dana"))).toBe("illegal_transition");
    const b = (await svc.propose(proposal({ accountId: 3 }))).action;
    await svc.reject(b.id, "human:Dana", "no");
    expect(await code(svc.edit(b.id, email, "human:Dana"))).toBe("illegal_transition");
  });
});

describe("approve and execute", () => {
  it.each([
    ["email", email, "email_outbox"],
    ["discount", discount, "discount_codes"],
    ["alert", alert, "alert_sink"],
  ] as const)("executes a %s once and logs the transitions", async (kind, payload, table) => {
    const { svc, calls } = mk();
    const { action } = await svc.propose(proposal({ kind, payload }));
    const done = await svc.approve(action.id, "human:Dana");
    expect(done.status).toBe("executed");
    expect(done.decidedAt).not.toBeNull();
    expect(done.executedAt).not.toBeNull();
    expect(calls()).toBe(1);
    expect((await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n).toBe(1);
    const log = await svc.log(action.id);
    expect(log.map((l) => [l.event, l.actor])).toEqual([
      ["proposed", "agent"],
      ["approved", "human:Dana"],
      ["executed", "system"],
    ]);
  });

  it("re-checks policy at approve and leaves the action proposed", async () => {
    const { svc, calls } = mk();
    const { action } = await svc.propose(proposal({ kind: "discount", payload: discount }));
    // A payload that bypassed edit (direct write) must still be stopped at approve.
    await pool.query("UPDATE actions SET payload = $2 WHERE id = $1", [
      action.id,
      JSON.stringify({ percent: 40, months: 3 }),
    ]);
    expect(await code(svc.approve(action.id, "human:Dana"))).toBe("policy_violation");
    expect((await svc.get(action.id))?.status).toBe("proposed");
    expect(calls()).toBe(0);
  });

  it("a provider failure sets status failed and logs the reason", async () => {
    const boom: ActionProviders = {
      ...createFakeProviders(pool),
      email: {
        send: () => Promise.reject(new Error("smtp down")),
      },
    };
    const svc = createActionService({ db: pool, providers: boom });
    const { action } = await svc.propose(proposal());
    const done = await svc.approve(action.id, "human:Dana");
    expect(done.status).toBe("failed");
    const last = (await svc.log(action.id)).at(-1);
    expect(last).toMatchObject({ event: "failed", reason: "smtp down", actor: "system" });
    expect((await pool.query("SELECT count(*)::int AS n FROM email_outbox")).rows[0].n).toBe(0);
    // Terminal: approving again changes nothing.
    expect((await svc.approve(action.id, "human:Dana")).status).toBe("failed");
  });
});

describe("reject", () => {
  it("requires a reason and records it", async () => {
    const { svc } = mk();
    const { action } = await svc.propose(proposal());
    expect(await code(svc.reject(action.id, "human:Dana", "   "))).toBe("reason_required");
    expect((await svc.get(action.id))?.status).toBe("proposed");
    const r = await svc.reject(action.id, "human:Dana", " discount too high ");
    expect(r.status).toBe("rejected");
    expect((await svc.log(action.id)).at(-1)).toMatchObject({
      event: "rejected",
      reason: "discount too high",
    });
  });
});

describe("state machine", () => {
  it("refuses every illegal transition", async () => {
    const { svc, calls } = mk();
    const rejected = (await svc.propose(proposal({ accountId: 1 }))).action;
    await svc.reject(rejected.id, "human:Dana", "no");
    const executed = (await svc.propose(proposal({ accountId: 2 }))).action;
    await svc.approve(executed.id, "human:Dana");
    const fresh = (await svc.propose(proposal({ accountId: 3 }))).action;

    expect(await code(svc.approve(rejected.id, "human:Dana"))).toBe("illegal_transition");
    expect(await code(svc.execute(rejected.id))).toBe("illegal_transition");
    expect(await code(svc.execute(fresh.id))).toBe("illegal_transition");
    expect(await code(svc.reject(executed.id, "human:Dana", "late"))).toBe("illegal_transition");
    expect(await code(svc.approve(999, "human:Dana"))).toBe("not_found");
    expect((await svc.get(rejected.id))?.status).toBe("rejected");
    expect((await svc.get(fresh.id))?.status).toBe("proposed");
    expect(calls()).toBe(1);
  });

  it("execute on an executed action is a no-op", async () => {
    const { svc, calls } = mk();
    const { action } = await svc.propose(proposal());
    await svc.approve(action.id, "human:Dana");
    expect((await svc.execute(action.id)).status).toBe("executed");
    expect(calls()).toBe(1);
  });
});

describe("idempotent execution (randomized interleavings)", () => {
  // Deterministic PRNG so a failure reproduces.
  function rng(seed: number): () => number {
    let x = seed;
    return () => {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      return x / 2 ** 32;
    };
  }

  it("double approve, concurrent approve and extra execute run the provider exactly once", async () => {
    const rand = rng(42);
    const kinds = [
      ["email", email],
      ["discount", discount],
      ["alert", alert],
    ] as const;
    for (let round = 0; round < 12; round++) {
      await resetDb(pool);
      await seedAccounts();
      const { svc, calls } = mk();
      const [kind, payload] = kinds[Math.floor(rand() * kinds.length)] ?? kinds[0];
      const { action } = await svc.propose(proposal({ kind, payload }));
      const n = 2 + Math.floor(rand() * 6);
      const ops = Array.from({ length: n }, () =>
        rand() < 0.7
          ? svc.approve(action.id, "human:Dana")
          : svc.execute(action.id).catch((e: unknown) => {
              // execute before the first approve commits is a legal refusal
              if (!(e instanceof ActionError && e.code === "illegal_transition")) throw e;
              return undefined;
            }),
      );
      ops.push(svc.approve(action.id, "human:Dana"));
      const results = await Promise.all(ops);
      expect(calls(), `round ${round}`).toBe(1);
      expect((await svc.get(action.id))?.status).toBe("executed");
      for (const r of results) if (r) expect(r.id).toBe(action.id);
      const events = (await svc.log(action.id)).map((l) => l.event);
      expect(events, `round ${round}`).toEqual(["proposed", "approved", "executed"]);
    }
  }, 60_000);
});

describe("fake providers", () => {
  const harnessFor = async () => {
    await resetDb(pool);
    await seedAccounts();
    let i = 0;
    return {
      providers: createFakeProviders(pool),
      accountId: 1,
      async newActionId() {
        const kinds = ["email", "discount", "alert"] as const;
        const { rows } = await pool.query<{ id: number }>(
          `INSERT INTO actions (account_id, kind, status, payload, idempotency_key, proposed_by)
           VALUES (1, $1, 'rejected', '{}', $2, 'agent') RETURNING id`,
          [kinds[i % 3], `fake-${i++}`],
        );
        return (rows[0] as { id: number }).id;
      },
    };
  };
  runProviderContract("fakes", harnessFor);

  it("write exactly one row per action id in their tables", async () => {
    const h = await harnessFor();
    const id = await h.newActionId();
    await h.providers.email.send({
      actionId: id,
      accountId: 1,
      to: "a@b.example",
      subject: "s",
      body: "b",
    });
    await h.providers.email.send({
      actionId: id,
      accountId: 1,
      to: "a@b.example",
      subject: "s",
      body: "b",
    });
    expect((await pool.query("SELECT count(*)::int AS n FROM email_outbox")).rows[0].n).toBe(1);
  });
});
