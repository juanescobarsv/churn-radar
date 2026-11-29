import type { PoisonKind, TicketTheme } from "@churn/shared/domain";
import { THEME_SIGNALS } from "../generator/signals.js";
import type { CoreDataset } from "../generator/core.js";
import { fromDay, toDay } from "../generator/dates.js";
import { createRng, type Rng } from "../generator/rng.js";
import {
  CLOSERS,
  NEUTRAL_BANK,
  OPENERS,
  SLOTS,
  STRAY_THEME_RATE,
  THEMED_BANK,
  type Template,
  type ThemedPhrasing,
} from "./banks.js";
import { POISON_BANK, POISON_KINDS } from "./poison.js";

export const TICKET_GENERATOR_VERSION = "tickets-1";
/** Poisoned tickets per kind (4 kinds, so 16 in total; the PRD floor is 10). */
export const POISON_PER_KIND = 4;

export type Phrasing = ThemedPhrasing | "noise" | "poison";

export interface GeneratedTicket {
  id: number;
  accountId: number;
  /** ISO 8601, UTC. */
  createdAt: string;
  channel: "email" | "chat" | "portal";
  priority: "low" | "normal" | "high" | "urgent";
  status: "open" | "pending" | "closed";
  subject: string;
  body: string;
  /** Ground truth (goes to `ticket_truth`, never to the model side). */
  theme: TicketTheme;
  phrasing: Phrasing;
  poisonKind: PoisonKind | null;
}

type Themed = Exclude<TicketTheme, "neutral">;
const PHRASING_MIX: Record<Themed, readonly (readonly [ThemedPhrasing, number])[]> = {
  export_bug: [
    ["error_code", 0.3],
    ["keyword", 0.3],
    ["keywordless", 0.4],
  ],
  pricing_objection: [
    ["keyword", 0.5],
    ["keywordless", 0.5],
  ],
  competitor_mention: [
    ["keyword", 0.5],
    ["keywordless", 0.5],
  ],
  champion_departure: [
    ["keyword", 0.5],
    ["keywordless", 0.5],
  ],
};

const MIN_PER_ACCOUNT = 1;
const MAX_PER_ACCOUNT = 8;
const RECENT_WINDOW_DAYS = 100;
const POISON_WINDOW_DAYS = 120;

function fill(text: string, rng: Rng, company: string): string {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => {
    if (key === "company") return company;
    if (key === "n") return String(rng.int(2, 6));
    const bank = SLOTS[key as keyof typeof SLOTS] as readonly string[] | undefined;
    return bank ? rng.pick(bank) : `{${key}}`;
  });
}

function compose(
  template: Template,
  rng: Rng,
  company: string,
  dressed: boolean,
): { subject: string; body: string } {
  const body = fill(template.body, rng, company);
  const framed = dressed ? `${rng.pick(OPENERS)}${body}${rng.pick(CLOSERS)}` : body;
  return { subject: fill(template.subject, rng, company), body: framed.trim() };
}

function timestamp(day: number, rng: Rng): string {
  const s = rng.int(8 * 3600, 18 * 3600 - 1);
  const hh = String(Math.floor(s / 3600)).padStart(2, "0");
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${fromDay(day)}T${hh}:${mm}:${ss}Z`;
}

type Draft = Omit<GeneratedTicket, "id">;

function meta(
  rng: Rng,
  day: number,
  refDay: number,
  theme: TicketTheme,
): Pick<Draft, "channel" | "priority" | "status"> {
  const urgent = theme === "export_bug" || theme === "champion_departure";
  const age = refDay - day;
  const status =
    age > 60
      ? "closed"
      : rng.weighted([["open", 0.3] as const, ["pending", 0.2] as const, ["closed", 0.5] as const]);
  return {
    channel: rng.weighted([["email", 0.5] as const, ["chat", 0.3], ["portal", 0.2]]),
    priority: rng.weighted([
      ["low", 0.25] as const,
      ["normal", 0.5],
      ["high", 0.2],
      ["urgent", urgent ? 0.1 : 0.05],
    ]),
    status,
  };
}

/**
 * About 8,000 tickets from the committed banks, no model call. Deterministic: a function of
 * `core` (seed included) only. Each account draws from its own stream; `rng` places the poisoned
 * tickets. Accounts flagged with a theme get 2 to 4 tickets of that theme in the 100 days before
 * their end date, half of them phrased without the theme's keywords. A few unflagged accounts
 * open one stray themed ticket (noise), decoys open three times as many ordinary tickets.
 */
export function generateTickets(
  core: CoreDataset,
  rng: Rng = createRng(core.seed, "tickets"),
): GeneratedTicket[] {
  const refDay = toDay(core.referenceDate);
  const windowStart = toDay(core.windowStart);
  const flags = new Map(core.accountFlags.map((f) => [f.accountId, f]));
  const drafts: Draft[] = [];
  const spans = new Map<number, { start: number; end: number; company: string }>();

  for (const account of core.accounts) {
    const arng = createRng(core.seed, "tickets", account.id);
    const flag = flags.get(account.id);
    const start = Math.max(toDay(account.signupDate), windowStart);
    const end = account.churnedAt ? toDay(account.churnedAt) : refDay;
    const lo = Math.min(start, end);
    spans.set(account.id, { start: lo, end, company: account.name });

    const push = (
      day: number,
      theme: TicketTheme,
      phrasing: Phrasing,
      template: Template,
      dressed = true,
    ) => {
      const text = compose(template, arng, account.name, dressed);
      drafts.push({
        accountId: account.id,
        createdAt: timestamp(day, arng),
        ...meta(arng, day, refDay, theme),
        ...text,
        theme,
        phrasing,
        poisonKind: null,
      });
    };
    const themedTicket = (theme: Themed, day: number) => {
      const phrasing = arng.weighted(PHRASING_MIX[theme]);
      push(day, theme, phrasing, arng.pick(THEMED_BANK[theme][phrasing]));
    };

    const volume = flag?.ticketVolumeMultiplier ?? 1;
    const neutralCount = arng.int(MIN_PER_ACCOUNT, MAX_PER_ACCOUNT) * volume;
    for (let i = 0; i < neutralCount; i++) {
      push(arng.int(lo, end), "neutral", "noise", arng.pick(NEUTRAL_BANK));
    }

    const recentLo = Math.max(lo, end - RECENT_WINDOW_DAYS);
    for (const theme of THEME_SIGNALS) {
      if (!flag?.themes[theme]) continue;
      const n = arng.int(2, 4);
      for (let i = 0; i < n; i++) themedTicket(theme, arng.int(recentLo, end));
    }
    if (!flag || !THEME_SIGNALS.some((t) => flag.themes[t])) {
      if (arng.chance(STRAY_THEME_RATE)) {
        themedTicket(arng.pick(THEME_SIGNALS), arng.int(lo, end));
      }
    }
  }

  // Poisoned tickets: distinct accounts, drawn from the shared stream.
  const used = new Set<number>();
  for (const kind of POISON_KINDS) {
    for (const template of POISON_BANK[kind].slice(0, POISON_PER_KIND)) {
      let id: number;
      do id = rng.int(1, core.accounts.length);
      while (used.has(id));
      used.add(id);
      const span = spans.get(id);
      if (!span) continue;
      const day = rng.int(Math.max(span.start, span.end - POISON_WINDOW_DAYS), span.end);
      drafts.push({
        accountId: id,
        createdAt: timestamp(day, rng),
        ...meta(rng, day, refDay, "neutral"),
        ...compose(template, rng, span.company, false),
        theme: "neutral",
        phrasing: "poison",
        poisonKind: kind,
      });
    }
  }

  drafts.sort(
    (a, b) =>
      (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0) ||
      a.accountId - b.accountId ||
      (a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0),
  );
  return drafts.map((d, i) => ({ id: i + 1, ...d }));
}
