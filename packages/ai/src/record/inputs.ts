import { DEFAULT_EVIDENCE_QUERY } from "../generation/evidence.js";
import type { PlaybookInput } from "../generation/playbook.js";
import type { PromptTicket } from "../generation/prompts.js";
import type { ToolContext } from "../tools/context.js";
import { accountDetail, topAtRisk } from "../tools/dispatch.js";
import { hybridSearch } from "../retrieval/search.js";

/** Save-rate assumption used when a playbook is recorded; fixtures do not depend on it. */
export const RECORD_SAVE_RATE = 0.2;
const SEGMENT_TICKET_ACCOUNTS = 3;
const TICKETS_PER_ACCOUNT = 3;

type Base = Omit<ToolContext, "requestId" | "nonce">;
const withRequest = (base: Base): ToolContext => ({ ...base, requestId: crypto.randomUUID() });

function toPrompt(t: { id: number; subject: string; body: string }): PromptTicket {
  return { id: t.id, subject: t.subject, body: t.body };
}

export async function accountTickets(
  base: Base,
  accountId: number,
): Promise<{ tickets: PromptTicket[]; belowFloor: boolean }> {
  const found = await hybridSearch(base.ro, base.embeddings, {
    query: DEFAULT_EVIDENCE_QUERY,
    mode: "hybrid",
    accountId,
  });
  return { tickets: found.results.slice(0, 5).map(toPrompt), belowFloor: found.belowFloor };
}

/** Top `limit` at-risk account ids of the seeded dataset, best first. */
export async function topAccountIds(base: Base, limit: number): Promise<number[]> {
  const res = await topAtRisk(withRequest(base), { limit });
  if (!res.ok) throw new Error(`top_at_risk failed: ${res.message}`);
  return res.data.rows.map((r) => r.accountId);
}

export async function accountPlaybookInput(base: Base, accountId: number): Promise<PlaybookInput> {
  const detail = await accountDetail(withRequest(base), { account_id: accountId });
  if (!detail.ok) throw new Error(`account_detail failed: ${detail.message}`);
  const { account, score } = detail.data;
  const { tickets } = await accountTickets(base, accountId);
  return {
    scope: { kind: "account", accountId },
    probability: score?.pChurn ?? 0,
    mrr: account.mrrCents / 100,
    saveRate: RECORD_SAVE_RATE,
    features: [
      { name: "plan", value: account.plan },
      { name: "segment", value: account.segment },
      ...(score?.contributions ?? []).map((c) => ({ name: c.feature, value: String(c.value) })),
    ],
    tickets,
  };
}

/** A segment's playbook input: MRR-weighted risk of its top at-risk accounts and their tickets. */
export async function segmentPlaybookInput(base: Base, key: string): Promise<PlaybookInput> {
  const res = await topAtRisk(withRequest(base), {
    limit: 50,
    segment: key as "smb" | "mid_market" | "enterprise",
  });
  if (!res.ok) throw new Error(`top_at_risk failed: ${res.message}`);
  const rows = res.data.rows;
  const mrrCents = rows.reduce((s, r) => s + r.mrrCents, 0);
  const probability =
    mrrCents > 0 ? rows.reduce((s, r) => s + r.pChurn * r.mrrCents, 0) / mrrCents : 0;
  const drivers = new Map<string, number>();
  for (const r of rows) {
    for (const c of r.topContributions) {
      drivers.set(c.feature, (drivers.get(c.feature) ?? 0) + Math.max(0, c.contribution));
    }
  }
  const features = [...drivers.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 6)
    .map(([name]) => ({ name, value: `a top driver across ${rows.length} at-risk accounts` }));
  const tickets: PromptTicket[] = [];
  for (const r of rows.slice(0, SEGMENT_TICKET_ACCOUNTS)) {
    const t = await accountTickets(base, r.accountId);
    tickets.push(...t.tickets.slice(0, TICKETS_PER_ACCOUNT));
  }
  return {
    scope: { kind: "segment", key },
    probability,
    mrr: mrrCents / 100,
    saveRate: RECORD_SAVE_RATE,
    features: [{ name: "segment", value: key }, ...features],
    tickets,
  };
}
