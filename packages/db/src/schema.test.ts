import { is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import * as schema from "./schema.js";
import { ANALYTICS_VIEWS, PASSTHROUGH_VIEWS } from "./views.js";

const tables: PgTable[] = Object.values(schema as Record<string, unknown>).filter(
  (v): v is PgTable => is(v, PgTable),
);
const configs = tables.map((t) => getTableConfig(t));
const byName = new Map(configs.map((c) => [c.name, c]));

describe("schema", () => {
  it("BASE_TABLES lists exactly the tables the schema defines", () => {
    expect([...schema.BASE_TABLES].sort()).toEqual([...byName.keys()].sort());
  });

  it("every foreign key points at an existing base table and column", () => {
    for (const c of configs) {
      for (const fk of c.foreignKeys) {
        const ref = fk.reference();
        const target = getTableConfig(ref.foreignTable);
        expect(schema.BASE_TABLES, `${c.name} -> ${target.name}`).toContain(target.name);
        const columns = target.columns.map((col) => col.name);
        for (const col of ref.foreignColumns) expect(columns).toContain(col.name);
        expect(ref.columns.length).toBe(ref.foreignColumns.length);
      }
    }
  });

  it("every table has a primary key", () => {
    for (const c of configs) {
      const hasPk = c.columns.some((col) => col.primary) || c.primaryKeys.length > 0;
      expect(hasPk, c.name).toBe(true);
    }
  });

  it("embedding columns use the shared dimension count", () => {
    expect(schema.EMBEDDING_DIMS).toBe(384);
    for (const name of ["tickets", "query_embeddings"]) {
      const col = byName.get(name)?.columns.find((c) => c.name === "embedding");
      expect((col as unknown as { dimensions?: number }).dimensions).toBe(schema.EMBEDDING_DIMS);
    }
  });

  it("ground truth lives in base tables only and no analytics view shares its name", () => {
    for (const truth of ["account_truth", "ticket_truth", "query_embeddings"]) {
      expect(schema.BASE_TABLES).toContain(truth);
      expect(ANALYTICS_VIEWS as readonly string[]).not.toContain(truth);
    }
  });
});

describe("analytics views", () => {
  it("lists each view once and the pass-through views are a subset", () => {
    expect(new Set(ANALYTICS_VIEWS).size).toBe(ANALYTICS_VIEWS.length);
    for (const v of PASSTHROUGH_VIEWS) expect(ANALYTICS_VIEWS).toContain(v);
  });
});
