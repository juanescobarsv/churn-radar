import { describe, expect, it } from "vitest";
import { assertSeedTarget, isLocalDatabaseUrl } from "./guard.js";

describe("seed target guard", () => {
  it("accepts local hosts", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      expect(isLocalDatabaseUrl(`postgres://u:p@${host}:5434/churn`)).toBe(true);
      expect(() => assertSeedTarget(`postgres://u:p@${host}:5434/churn`, false)).not.toThrow();
    }
  });

  it("refuses a remote host unless remote seeding is allowed", () => {
    const remote = "postgres://u:p@ep-example-123.us-east-2.aws.neon.tech/churn?sslmode=require";
    expect(() => assertSeedTarget(remote, false)).toThrow(/SEED_ALLOW_REMOTE=1/);
    expect(() => assertSeedTarget(remote, true)).not.toThrow();
  });

  it("is not fooled by a host query override, and never echoes the URL", () => {
    const sneaky = "postgres://u:p@localhost/churn?host=db.example.com";
    expect(isLocalDatabaseUrl(sneaky)).toBe(false);
    try {
      assertSeedTarget(sneaky, false);
      expect.unreachable();
    } catch (err) {
      expect(String(err)).not.toContain("example.com");
    }
    expect(() => assertSeedTarget("not a url", true)).toThrow(/valid URL/);
  });

  it("checks every repeated host and hostaddr value, and rejects an empty host", () => {
    for (const url of [
      "postgres://u:p@localhost/churn?host=localhost&host=evil.example.com",
      "postgres://u:p@localhost/churn?host=evil.example.com&host=localhost",
      "postgres://u:p@localhost/churn?hostaddr=203.0.113.9",
      "postgres://u:p@localhost/churn?hostaddr=127.0.0.1&hostaddr=203.0.113.9",
    ]) {
      expect(isLocalDatabaseUrl(url), url).toBe(false);
      expect(() => assertSeedTarget(url, false)).toThrow(/SEED_ALLOW_REMOTE/);
    }
    // An empty host is not a valid URL, so it is refused outright.
    expect(isLocalDatabaseUrl("postgres://u:p@/churn")).toBe(false);
    expect(isLocalDatabaseUrl("postgres://u:p@localhost/churn?host=localhost&host=127.0.0.1")).toBe(
      true,
    );
  });
});
