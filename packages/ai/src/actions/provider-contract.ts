import { describe, expect, it } from "vitest";
import type { ActionProviders } from "./providers.js";

export interface ProviderContractHarness {
  providers: ActionProviders;
  accountId: number;
  /** Returns an action id the provider has not seen. The fakes need a real `actions` row. */
  newActionId(): Promise<number>;
}

/**
 * The behaviour every provider implementation (fake or real) must show. Call it inside a test
 * file; `setup` runs before each case.
 */
export function runProviderContract(
  name: string,
  setup: () => Promise<ProviderContractHarness>,
): void {
  describe(`provider contract: ${name}`, () => {
    it("email: returns a reference and is idempotent per action id", async () => {
      const h = await setup();
      const id = await h.newActionId();
      const req = {
        actionId: id,
        accountId: h.accountId,
        to: "pat@customer.example",
        subject: "Hi",
        body: "Hello",
      };
      const first = await h.providers.email.send(req);
      const second = await h.providers.email.send({ ...req, subject: "Changed" });
      expect(first.ref).not.toBe("");
      expect(second).toEqual(first);
      const other = await h.providers.email.send({ ...req, actionId: await h.newActionId() });
      expect(other.ref).not.toBe(first.ref);
    });

    it("discount: returns an uppercase code that honors the prefix and is idempotent", async () => {
      const h = await setup();
      const id = await h.newActionId();
      const req = {
        actionId: id,
        accountId: h.accountId,
        percent: 10,
        months: 3,
        codePrefix: "WIN",
      };
      const first = await h.providers.discount.createCode(req);
      expect(first.code).toMatch(/^WIN[A-Z0-9-]+$/);
      expect(await h.providers.discount.createCode(req)).toEqual(first);
      const other = await h.providers.discount.createCode({
        ...req,
        actionId: await h.newActionId(),
      });
      expect(other.code).not.toBe(first.code);
      const bare = await h.providers.discount.createCode({
        actionId: await h.newActionId(),
        accountId: h.accountId,
        percent: 5,
        months: 1,
      });
      expect(bare.code).toMatch(/^[A-Z0-9-]+$/);
    });

    it("alert: returns a reference and is idempotent per action id", async () => {
      const h = await setup();
      const id = await h.newActionId();
      const req = {
        actionId: id,
        accountId: h.accountId,
        channel: "csm",
        summary: "Usage falling",
        severity: "high" as const,
      };
      const first = await h.providers.alert.notify(req);
      expect(first.ref).not.toBe("");
      expect(await h.providers.alert.notify(req)).toEqual(first);
    });

    it("concurrent calls for one action id agree on a single result", async () => {
      const h = await setup();
      const id = await h.newActionId();
      const req = {
        actionId: id,
        accountId: h.accountId,
        to: "pat@customer.example",
        subject: "Hi",
        body: "Hello",
      };
      const results = await Promise.all(
        Array.from({ length: 5 }, () => h.providers.email.send(req)),
      );
      expect(new Set(results.map((r) => r.ref)).size).toBe(1);
      const d = { actionId: id, accountId: h.accountId, percent: 10, months: 3 };
      const codes = await Promise.all(
        Array.from({ length: 5 }, () => h.providers.discount.createCode(d)),
      );
      expect(new Set(codes.map((c) => c.code)).size).toBe(1);
    });
  });
}
