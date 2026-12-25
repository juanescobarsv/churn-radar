import { expect, test, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { THEME_KEY, type Theme } from "../src/components/shell/theme";
import { loadRootEnv } from "../src/lib/root-env";

// Needs the seeded database (pnpm db:setup) and AI_PROVIDER=replay. Run with SEEDED_DB=1.
// Each test seeds its own proposed action on its own SMB account, drives the real UI and API,
// then reads actions, action_log and the fake provider tables to check what really happened.

loadRootEnv();
test.skip(!process.env.SEEDED_DB, "needs the seeded database");
test.describe.configure({ timeout: 60_000 });

const THEMES: Theme[] = ["light", "dark"];
const FIXTURE_ACCOUNTS = [225, 1438, 1446];
const HUMAN = "human:reviewer";

type Kind = "email" | "discount" | "alert";

const PAYLOADS: Record<Kind, Record<string, unknown>> = {
  email: {
    subject: "Checking in after your recent tickets",
    body: "Hello,\n\nI would like to hear how things are going and where we can help.\n\nBest,\nYour CSM",
    to_contact: "ops@example.invalid",
  },
  discount: { percent: 10, months: 3, code_prefix: "SAVE" },
  alert: {
    channel: "csm-escalations",
    summary: "Account shows repeated export failures. Review before renewal.",
    severity: "high",
  },
};

let pool: Pool;
const seeded: number[] = [];

test.beforeAll(() => {
  pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
});

test.afterEach(async () => {
  // Free the one-open-action-per-kind slot; the log stays untouched (it is append-only).
  await pool.query(
    "UPDATE actions SET status = 'rejected' WHERE id = ANY($1::int[]) AND status IN ('proposed', 'approved')",
    [seeded.splice(0)],
  );
});

test.afterAll(async () => {
  await pool.end();
});

/** The n-th SMB account that is not one of the replay-fixture accounts. */
async function pickAccount(n: number): Promise<{ id: number; name: string }> {
  const { rows } = await pool.query<{ id: number; name: string }>(
    `SELECT id, name FROM accounts
      WHERE segment = 'smb' AND churned_at IS NULL AND NOT (id = ANY($1::int[]))
      ORDER BY id OFFSET $2 LIMIT 1`,
    [FIXTURE_ACCOUNTS, n],
  );
  const row = rows[0];
  if (!row) throw new Error("not enough SMB accounts");
  return row;
}

/** Inserts a proposed action as the agent would have filed it, plus its `proposed` log entry. */
async function seed(
  n: number,
  kind: Kind,
  payload: Record<string, unknown> = PAYLOADS[kind],
): Promise<{ id: number; accountId: number; accountName: string }> {
  const account = await pickAccount(n);
  const { rows } = await pool.query<{ id: number }>(
    // Dated yesterday, so test rows do not use up today's DAILY_ACTION_CAP.
    `INSERT INTO actions (account_id, kind, payload, idempotency_key, proposed_by, created_at)
     VALUES ($1, $2, $3, $4, 'agent', now() - interval '1 day') RETURNING id`,
    [account.id, kind, JSON.stringify(payload), `e2e:${randomUUID()}`],
  );
  const id = (rows[0] as { id: number }).id;
  seeded.push(id);
  await pool.query(
    "INSERT INTO action_log (action_id, event, actor) VALUES ($1, 'proposed', 'agent')",
    [id],
  );
  return { id, accountId: account.id, accountName: account.name };
}

async function useTheme(page: Page, theme: Theme) {
  await page.addInitScript(
    ([key, value]) => localStorage.setItem(key as string, value as string),
    [THEME_KEY, theme],
  );
}

async function openCard(page: Page, id: number): Promise<Locator> {
  await page.goto("/actions?status=all");
  const card = page.locator(`[data-testid="action-card"][data-action-id="${id}"]`);
  await expect(card).toBeVisible();
  return card;
}

const row = async (sql: string, params: unknown[]) => (await pool.query(sql, params)).rows;
const events = async (id: number) =>
  await row("SELECT event, actor, reason FROM action_log WHERE action_id = $1 ORDER BY id", [id]);

for (const theme of THEMES) {
  const t = THEMES.indexOf(theme) * 10;

  test.describe(`actions, ${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await useTheme(page, theme);
    });

    const approveCases: { kind: Kind; slot: number; table: string; caption: string }[] = [
      { kind: "email", slot: 0, table: "email_outbox", caption: "Email outbox" },
      { kind: "discount", slot: 1, table: "discount_codes", caption: "Discount codes" },
      { kind: "alert", slot: 2, table: "alert_sink", caption: "Alert sink" },
    ];
    for (const c of approveCases) {
      test(`approve a ${c.kind}: executes, writes ${c.table}, shows in the outbox and log`, async ({
        page,
      }) => {
        const a = await seed(t + c.slot, c.kind);
        const card = await openCard(page, a.id);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expect(card).toHaveAttribute("data-status", "proposed");
        await card.getByTestId("approve").click();
        await expect(card).toHaveAttribute("data-status", "executed");

        const [action] = await row(
          "SELECT status, decided_at, executed_at FROM actions WHERE id = $1",
          [a.id],
        );
        expect(action.status).toBe("executed");
        expect(action.decided_at).not.toBeNull();
        expect(action.executed_at).not.toBeNull();
        expect(await row(`SELECT account_id FROM ${c.table} WHERE action_id = $1`, [a.id])).toEqual(
          [{ account_id: a.accountId }],
        );
        expect((await events(a.id)).map((e) => e.event)).toEqual([
          "proposed",
          "approved",
          "executed",
        ]);
        expect((await events(a.id))[1]?.actor).toBe(HUMAN);

        await page.goto("/actions?view=outbox");
        const outbox = page.getByTestId("outbox");
        const sink = outbox.getByRole("table", { name: c.caption });
        await expect(sink.getByRole("row", { name: new RegExp(`#${a.id}\\b`) })).toBeVisible();
        if (c.kind === "email") {
          await expect(sink).toContainText(String(PAYLOADS.email.subject));
        } else if (c.kind === "discount") {
          await expect(sink).toContainText("10%");
        } else {
          await expect(sink).toContainText("Review before renewal");
        }

        await page.goto("/actions?view=log");
        const log = page.getByTestId("action-log");
        await expect(
          log.getByRole("row", { name: new RegExp(`#${a.id}\\b.*executed`) }),
        ).toBeVisible();
        await expect(
          log.getByRole("row", { name: new RegExp(`#${a.id}\\b.*approved.*${HUMAN}`) }),
        ).toBeVisible();
      });
    }

    test("reject needs a reason, ends rejected, and writes nothing to the sinks", async ({
      page,
    }) => {
      const a = await seed(t + 3, "email");
      const card = await openCard(page, a.id);
      await card.getByTestId("reject").click();
      await expect(card.getByTestId("reject-confirm")).toBeVisible();
      await card.getByTestId("reject-confirm").click();
      // The reason field is required: nothing was sent.
      expect((await row("SELECT status FROM actions WHERE id = $1", [a.id]))[0]?.status).toBe(
        "proposed",
      );

      await card.getByTestId("reject-reason").fill("Customer asked us to pause outreach");
      await card.getByTestId("reject-confirm").click();
      await expect(card).toHaveAttribute("data-status", "rejected");

      expect(
        (await row("SELECT status, executed_at FROM actions WHERE id = $1", [a.id]))[0],
      ).toMatchObject({
        status: "rejected",
        executed_at: null,
      });
      expect(await row("SELECT 1 FROM email_outbox WHERE action_id = $1", [a.id])).toHaveLength(0);
      expect((await events(a.id)).at(-1)).toEqual({
        event: "rejected",
        actor: HUMAN,
        reason: "Customer asked us to pause outreach",
      });

      await page.goto("/actions?view=log");
      await expect(
        page.getByTestId("action-log").getByRole("row", {
          name: new RegExp(`#${a.id}\\b.*rejected.*Customer asked us to pause outreach`),
        }),
      ).toBeVisible();
      await page.goto("/actions?view=outbox");
      await expect(
        page
          .getByTestId("outbox")
          .getByRole("table", { name: "Email outbox" })
          .getByRole("row", { name: new RegExp(`#${a.id}\\b`) }),
      ).toHaveCount(0);
    });

    test("edit then approve: the executed discount carries the edited values", async ({ page }) => {
      const a = await seed(t + 4, "discount");
      const card = await openCard(page, a.id);
      await card.getByTestId("edit").click();
      await card.getByTestId("edit-percent").fill("12");
      await card.getByTestId("edit-months").fill("4");
      await card.getByTestId("edit-save").click();
      await expect(card.getByTestId("edit-form")).toHaveCount(0);
      await expect(card).toContainText("12");
      expect(
        (await row("SELECT payload FROM actions WHERE id = $1", [a.id]))[0]?.payload,
      ).toMatchObject({
        percent: 12,
        months: 4,
      });

      await card.getByTestId("approve").click();
      await expect(card).toHaveAttribute("data-status", "executed");
      expect(
        await row("SELECT percent, months FROM discount_codes WHERE action_id = $1", [a.id]),
      ).toEqual([{ percent: 12, months: 4 }]);
      expect((await events(a.id)).map((e) => e.event)).toEqual([
        "proposed",
        "edited",
        "approved",
        "executed",
      ]);

      await page.goto("/actions?view=outbox");
      await expect(
        page
          .getByRole("table", { name: "Discount codes" })
          .getByRole("row", { name: new RegExp(`#${a.id}\\b.*12%.*4`) }),
      ).toBeVisible();
    });

    test("policy refusal: an over-limit edit and an over-limit approve are refused and change nothing", async ({
      page,
    }) => {
      const edited = await seed(t + 5, "discount");
      const card = await openCard(page, edited.id);
      await card.getByTestId("edit").click();
      await card.getByTestId("edit-percent").fill("90");
      await card.getByTestId("edit-save").click();
      await expect(card.getByTestId("action-error")).toContainText(/exceeds/i);
      expect(
        (await row("SELECT payload FROM actions WHERE id = $1", [edited.id]))[0]?.payload,
      ).toMatchObject({
        percent: 10,
      });

      // A row written past the propose check (a direct write) is still stopped at approve.
      const over = await seed(t + 6, "discount", { percent: 90, months: 3, code_prefix: "SAVE" });
      const overCard = await openCard(page, over.id);
      await overCard.getByTestId("approve").click();
      await expect(overCard.getByTestId("action-error")).toContainText(/exceeds/i);
      await expect(overCard).toHaveAttribute("data-status", "proposed");

      expect(
        (await row("SELECT status, decided_at FROM actions WHERE id = $1", [over.id]))[0],
      ).toEqual({
        status: "proposed",
        decided_at: null,
      });
      expect(
        await row("SELECT 1 FROM discount_codes WHERE action_id = ANY($1::int[])", [
          [edited.id, over.id],
        ]),
      ).toHaveLength(0);
      expect((await events(over.id)).map((e) => e.event)).toEqual(["proposed"]);
    });

    test("a double approve runs the provider once", async ({ page }) => {
      const a = await seed(t + 7, "alert");
      const url = `/api/actions/${a.id}/approve`;
      const [first, second] = await Promise.all([
        page.request.post(url, { data: { actor: HUMAN } }),
        page.request.post(url, { data: { actor: HUMAN } }),
      ]);
      expect([first.status(), second.status()]).toEqual([200, 200]);
      const third = await page.request.post(url, { data: { actor: HUMAN } });
      expect(third.status()).toBe(200);

      expect(await row("SELECT 1 FROM alert_sink WHERE action_id = $1", [a.id])).toHaveLength(1);
      expect((await events(a.id)).map((e) => e.event)).toEqual([
        "proposed",
        "approved",
        "executed",
      ]);
      const card = await openCard(page, a.id);
      await expect(card).toHaveAttribute("data-status", "executed");
      await expect(card.getByTestId("approve")).toHaveCount(0);
    });
  });
}

test("the decide route refuses an agent actor and leaves the action proposed", async ({
  request,
}) => {
  const a = await seed(20, "alert");
  for (const actor of ["agent", "system"]) {
    const res = await request.post(`/api/actions/${a.id}/approve`, { data: { actor } });
    expect(res.status()).toBe(400);
  }
  expect((await row("SELECT status FROM actions WHERE id = $1", [a.id]))[0]?.status).toBe(
    "proposed",
  );
  expect(await row("SELECT 1 FROM alert_sink WHERE action_id = $1", [a.id])).toHaveLength(0);
});

test("propose from a recorded account files agent drafts in the queue", async ({ page }) => {
  await pool.query(
    "UPDATE actions SET status = 'rejected' WHERE account_id = 1438 AND status IN ('proposed', 'approved')",
  );
  await page.goto("/accounts/1438");
  const utcDay = () => new Date().toISOString().slice(0, 10);
  const clickedOn = utcDay();
  await page.getByTestId("propose").click();
  const outcomes = page.getByTestId("propose-outcomes");
  await expect(outcomes).toBeVisible();
  await expect(outcomes.getByRole("listitem")).toHaveCount(3);
  // The key holds the server's UTC day, which can turn between the click and the answer.
  const days = [clickedOn, utcDay()].map((day) => `ui:${day}:%`);
  for (const item of await outcomes.getByRole("listitem").all()) {
    await expect(item).toContainText(/Filed for review|Already filed today/);
  }

  const rows = await row(
    "SELECT id, kind, proposed_by FROM actions WHERE account_id = 1438 AND idempotency_key LIKE ANY($1) ORDER BY id",
    [days],
  );
  seeded.push(...rows.map((r) => r.id));
  expect(rows.map((r) => r.kind).sort()).toEqual(["alert", "discount", "email"]);
  for (const r of rows) expect(r.proposed_by).toBe("agent");

  await page.goto("/actions?status=all");
  for (const r of rows) {
    await expect(
      page.locator(`[data-testid="action-card"][data-action-id="${r.id}"]`),
    ).toBeVisible();
  }
});
