import "server-only";
import { accounts, tickets } from "@churn/db";
import { eq } from "drizzle-orm";
import { cache } from "react";
import { getDb } from "@/server/db";
import type { TicketRecord } from "./TicketView";

const MAX_INT4 = 2_147_483_647;

/** `"1234"` to 1234; anything that is not a plain positive int4 is null (no database call). */
export function parseTicketId(raw: string): number | null {
  if (!/^\d{1,10}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 && n <= MAX_INT4 ? n : null;
}

export const getTicket = cache(async (id: number): Promise<TicketRecord | null> => {
  const rows = await getDb()
    .select({
      id: tickets.id,
      subject: tickets.subject,
      body: tickets.body,
      channel: tickets.channel,
      priority: tickets.priority,
      status: tickets.status,
      createdAt: tickets.createdAt,
      accountId: tickets.accountId,
      accountName: accounts.name,
    })
    .from(tickets)
    .innerJoin(accounts, eq(accounts.id, tickets.accountId))
    .where(eq(tickets.id, id))
    .limit(1);
  return rows[0] ?? null;
});
