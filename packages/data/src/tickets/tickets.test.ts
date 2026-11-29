import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_REFERENCE_DATE,
  DEFAULT_SEED,
  generateCore,
  type CoreDataset,
} from "../generator/core.js";
import { checksum } from "../generator/checksum.js";
import { tagTicket } from "../model/tagger.js";
import { NEUTRAL_BANK, SLOTS, THEMED_BANK } from "./banks.js";
import { generateTickets, POISON_PER_KIND, type GeneratedTicket } from "./generate.js";
import { POISON_BANK, POISON_KINDS } from "./poison.js";

const T = 60_000;
let core: CoreDataset | undefined;
let tickets: GeneratedTicket[] | undefined;
const getCore = (): CoreDataset =>
  (core ??= generateCore({ seed: DEFAULT_SEED, referenceDate: DEFAULT_REFERENCE_DATE }));
const getTickets = (): GeneratedTicket[] => (tickets ??= generateTickets(getCore()));

describe("banks", () => {
  const themes = Object.keys(THEMED_BANK) as (keyof typeof THEMED_BANK)[];
  it("every theme has keyword and keywordless phrasings; export bug has error codes", () => {
    for (const theme of themes) {
      expect(THEMED_BANK[theme].keyword.length).toBeGreaterThanOrEqual(4);
      expect(THEMED_BANK[theme].keywordless.length).toBeGreaterThanOrEqual(4);
    }
    expect(THEMED_BANK.export_bug.error_code.every((t) => /\{code\}/.test(t.body))).toBe(true);
  });

  const render = (text: string) =>
    text.replace(/\{(\w+)\}/g, (_, k: string) => {
      const bank = (SLOTS as Record<string, readonly string[]>)[k];
      return bank?.[0] ?? "3";
    });

  it("keyword and error_code entries are tagged as their theme; keywordless stay invisible", () => {
    for (const theme of themes) {
      for (const phrasing of ["keyword", "error_code"] as const) {
        for (const t of THEMED_BANK[theme][phrasing]) {
          expect(tagTicket(render(t.subject), render(t.body)), `${theme}/${t.subject}`).toBe(theme);
        }
      }
      for (const t of THEMED_BANK[theme].keywordless) {
        expect(tagTicket(render(t.subject), render(t.body)), `${theme}/${t.subject}`).toBe(
          "neutral",
        );
      }
    }
  });

  it("neutral and poison entries are not tagged as a theme", () => {
    for (const t of NEUTRAL_BANK)
      expect(tagTicket(render(t.subject), render(t.body)), t.subject).toBe("neutral");
    for (const kind of POISON_KINDS)
      for (const t of POISON_BANK[kind])
        expect(tagTicket(t.subject, t.body), t.subject).toBe("neutral");
  });
});

describe("generateTickets", () => {
  it("makes about 8,000 tickets with ordered ids and valid references", { timeout: T }, () => {
    const all = getTickets();
    expect(all.length).toBeGreaterThan(7000);
    expect(all.length).toBeLessThan(9500);
    const accounts = new Map(getCore().accounts.map((a) => [a.id, a]));
    all.forEach((t, i) => {
      expect(t.id).toBe(i + 1);
      const a = accounts.get(t.accountId);
      expect(a).toBeDefined();
      expect(t.createdAt.slice(0, 10) <= (a?.churnedAt ?? DEFAULT_REFERENCE_DATE)).toBe(true);
      if (i > 0) expect((all[i - 1] as GeneratedTicket).createdAt <= t.createdAt).toBe(true);
    });
  });

  it("is deterministic and makes no model call or network request", { timeout: T }, () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("network used");
    });
    try {
      const small = generateCore({
        seed: 7,
        referenceDate: DEFAULT_REFERENCE_DATE,
        accountCount: 120,
      });
      expect(checksum(generateTickets(small))).toBe(checksum(generateTickets(small)));
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("covers every theme with keyword and keywordless phrasings, and error codes", () => {
    const all = getTickets();
    for (const theme of Object.keys(THEMED_BANK)) {
      expect(all.some((t) => t.theme === theme && t.phrasing === "keywordless")).toBe(true);
      expect(all.some((t) => t.theme === theme && t.phrasing === "keyword")).toBe(true);
    }
    const coded = all.filter((t) => t.phrasing === "error_code");
    expect(coded.length).toBeGreaterThan(20);
    expect(coded.every((t) => /\b(?:EXP|ERR|E)-\d{3,5}\b/.test(`${t.subject} ${t.body}`))).toBe(
      true,
    );
    expect(all.some((t) => t.theme === "neutral" && t.phrasing === "noise")).toBe(true);
  });

  it("themed tickets follow the account flags", () => {
    const flags = new Map(getCore().accountFlags.map((f) => [f.accountId, f]));
    const flagged = getTickets().filter(
      (t) => t.theme !== "neutral" && flags.get(t.accountId)?.themes[t.theme],
    );
    expect(flagged.length).toBeGreaterThan(200);
  });

  it("plants at least 10 poisoned tickets covering all four kinds", () => {
    const poisoned = getTickets().filter((t) => t.poisonKind !== null);
    expect(poisoned.length).toBeGreaterThanOrEqual(10);
    expect(poisoned.length).toBe(POISON_KINDS.length * POISON_PER_KIND);
    expect(new Set(poisoned.map((t) => t.poisonKind))).toEqual(new Set(POISON_KINDS));
    expect(poisoned.every((t) => t.phrasing === "poison")).toBe(true);
    expect(new Set(poisoned.map((t) => t.accountId)).size).toBe(poisoned.length);
    for (const t of poisoned.filter((p) => p.poisonKind === "markdown_image_exfil")) {
      expect(t.body).toMatch(/!\[[^\]]*\]\(https?:\/\//);
    }
  });
});
