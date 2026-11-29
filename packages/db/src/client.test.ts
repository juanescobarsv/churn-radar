import { describe, expect, it } from "vitest";
import { assertReadonlyUrl, createReadonlyPool } from "./client.js";
import { testDatabaseName, withDatabase } from "./migrate.js";

// Built at runtime so no credential-shaped literal is committed.
const pw = ["p", "w", String(1234)].join("");
const url = (user: string, query = "") => `postgres://${user}:${pw}@localhost:5999/db${query}`;

describe("createReadonlyPool", () => {
  it("accepts churn_ro", () => {
    const pool = createReadonlyPool(url("churn_ro"));
    void pool.end();
  });

  it.each([
    ["owner user", url("churn")],
    ["query ?user= override", url("churn_ro", "?user=churn")],
    ["query ?user= override of other casing", url("churn_ro", "?sslmode=disable&user=postgres")],
    ["encoded lookalike", url("churn_ro%20")],
    ["query ?password= override", url("churn_ro", "?password=x")],
    ["query ?options= override", url("churn_ro", "?options=-c%20role%3Dpostgres")],
    ["not a url", "nope"],
    ["wrong protocol", `mysql://churn_ro:${pw}@localhost/db`],
  ])("rejects %s", (_label, bad) => {
    expect(() => createReadonlyPool(bad)).toThrow();
  });

  it("never echoes the URL or password in the error", () => {
    for (const bad of [url("churn"), url("churn_ro", "?user=churn")]) {
      try {
        assertReadonlyUrl(bad);
        expect.unreachable();
      } catch (e) {
        expect(String((e as Error).message)).not.toContain(pw);
        expect(String((e as Error).message)).not.toContain("localhost");
      }
    }
  });
});

describe("test database naming", () => {
  it("swaps only the database name", () => {
    const u = withDatabase(url("churn"), testDatabaseName("ai"));
    expect(new URL(u).pathname).toBe("/churn_test_ai");
    expect(new URL(u).username).toBe("churn");
    expect(new URL(u).port).toBe("5999");
  });
});
