import type pg from "pg";
import { describe, expect, it } from "vitest";
import { syncReadonlyPassword } from "./role.js";

function fakeOwner() {
  const calls: string[] = [];
  const pool = {
    query: (sql: string) => (calls.push(sql), Promise.resolve({})),
  } as unknown as pg.Pool;
  return { pool, calls };
}
const urlWith = (password: string) => `postgres://churn_ro:${password}@localhost:5999/db`;

describe("syncReadonlyPassword", () => {
  it("quotes quotes and backslashes in the password", async () => {
    const { pool, calls } = fakeOwner();
    const tricky = `a'b\\c"; DROP ROLE x; --`;
    await syncReadonlyPassword(pool, urlWith(encodeURIComponent(tricky)));
    expect(calls).toHaveLength(1);
    const stmt = calls[0] as string;
    expect(stmt.startsWith("ALTER ROLE churn_ro PASSWORD ")).toBe(true);
    // The single quote is doubled, so the literal cannot be closed early.
    expect(stmt).toContain("a''b");
    expect(stmt).toMatch(/^ALTER ROLE churn_ro PASSWORD\s+E?'.*'$/s);
  });

  it("rejects an empty password and a non-churn_ro URL without querying", async () => {
    const { pool, calls } = fakeOwner();
    await expect(syncReadonlyPassword(pool, "postgres://churn_ro@localhost/db")).rejects.toThrow();
    await expect(syncReadonlyPassword(pool, "postgres://churn:x@localhost/db")).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});
