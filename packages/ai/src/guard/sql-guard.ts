// AST-based SQL guard for the `run_select` escape hatch (ADR-018, architecture 5.2).
//
// Allowlist, not denylist: every node type the walker does not explicitly know is rejected, as is
// every unknown property on the nodes it does know, so a parser upgrade cannot silently widen what
// passes. The SQL that runs is the re-serialized AST wrapped in an outer LIMIT, never the model's
// string; it is re-parsed and re-validated before it is returned. The read-only role is the
// backstop, not the plan.
import { parse, toSql, type Statement } from "pgsql-ast-parser";
import {
  ALLOWED_CAST_TYPES,
  ALLOWED_FUNCTIONS,
  ALLOWED_KEYWORDS,
  ANALYTICS_COLUMNS,
  ANALYTICS_SCHEMA,
  BLOCKED_REF_NAMES,
  ANALYTICS_VIEWS,
  MAX_AST_DEPTH,
  MAX_SQL_LENGTH,
  MAX_STRING_PIECES,
  OUTER_LIMIT,
} from "./allowlist.js";

export const GUARD_CODES = [
  "empty",
  "too_long",
  "parse_error",
  "multiple_statements",
  "not_select",
  "locking_clause",
  "dml_in_cte",
  "relation_not_allowed",
  "schema_qualified_function",
  "function_not_allowed",
  "type_not_allowed",
  "unsupported_node",
  "too_deep",
  "string_growth",
  "serialization_mismatch",
] as const;
export type GuardCode = (typeof GUARD_CODES)[number];

export type GuardResult =
  { ok: true; sql: string; relations: string[] } | { ok: false; code: GuardCode; reason: string };

class Rejection extends Error {
  constructor(
    readonly code: GuardCode,
    readonly reason: string,
  ) {
    super(reason);
  }
}
function reject(code: GuardCode, reason: string): never {
  throw new Rejection(code, reason);
}

// Loosely typed on purpose: the walker trusts nothing about shape and checks each property.
type Node = Record<string, unknown>;
type Scope = ReadonlySet<string>;
interface Ctx {
  relations: Set<string>;
  /** Names the query itself introduces (aliases, derived columns); allowed after a qualifier. */
  declared: Set<string>;
  /** Names used as `qualifier.name`, checked once the whole query has been walked. */
  qualified: Set<string>;
}

const FUNCTIONS: ReadonlySet<string> = new Set(ALLOWED_FUNCTIONS);
const CAST_TYPES: ReadonlySet<string> = new Set(ALLOWED_CAST_TYPES);
const KEYWORDS: ReadonlySet<string> = new Set(ALLOWED_KEYWORDS);
const VIEWS: ReadonlySet<string> = new Set(ANALYTICS_VIEWS);
const COLUMNS: ReadonlySet<string> = new Set(ANALYTICS_COLUMNS);
const BLOCKED_REFS: ReadonlySet<string> = new Set(BLOCKED_REF_NAMES);
const SELECT_LIKE = new Set(["select", "union", "union all", "values", "with", "with recursive"]);
const DML = new Set(["insert", "update", "delete"]);

function isNode(v: unknown): v is Node {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function asNode(v: unknown, what: string): Node {
  if (!isNode(v)) reject("unsupported_node", `unexpected ${what}`);
  return v;
}
function asArray(v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) reject("unsupported_node", `unexpected ${what}`);
  return v;
}
function optArray(v: unknown, what: string): unknown[] {
  return v === undefined || v === null ? [] : asArray(v, what);
}
function str(v: unknown, what: string): string {
  if (typeof v !== "string") reject("unsupported_node", `unexpected ${what}`);
  return v;
}

/** Fail closed on any property the walker does not know about. */
function only(node: Node, keys: readonly string[], what: string): void {
  for (const k of Object.keys(node)) {
    if (k !== "_location" && !keys.includes(k)) {
      reject("unsupported_node", `unsupported property "${k}" on ${what}`);
    }
  }
}

function checkDepth(depth: number): void {
  if (depth > MAX_AST_DEPTH) reject("too_deep", "query is nested too deeply");
}

// Statements ---------------------------------------------------------------------------------

function select(nodeIn: unknown, scope: Scope, ctx: Ctx, depth: number, nested: boolean): void {
  checkDepth(depth);
  const node = asNode(nodeIn, "statement");
  const type = str(node.type, "statement type");
  if (!SELECT_LIKE.has(type)) {
    if (DML.has(type)) {
      reject(
        nested ? "dml_in_cte" : "not_select",
        nested ? `${type} inside a CTE or subquery` : `${type} is not a SELECT`,
      );
    }
    reject("not_select", `${type} is not a SELECT`);
  }
  const d = depth + 1;
  switch (type) {
    case "select": {
      only(
        node,
        [
          "type",
          "columns",
          "from",
          "where",
          "groupBy",
          "having",
          "limit",
          "orderBy",
          "distinct",
          "for",
          "skip",
        ],
        "SELECT",
      );
      if (node.for !== undefined && node.for !== null) {
        reject("locking_clause", "locking clauses (FOR UPDATE/SHARE) are not allowed");
      }
      if (node.skip !== undefined && node.skip !== null) {
        reject("locking_clause", "NOWAIT / SKIP LOCKED are not allowed");
      }
      if (optArray(node.columns, "columns").length === 0) {
        reject("unsupported_node", "a SELECT needs at least one column");
      }
      for (const c of optArray(node.columns, "columns")) {
        const col = asNode(c, "column");
        only(col, ["expr", "alias"], "column");
        expr(col.expr, scope, ctx, d);
        declareColumn(col, ctx);
      }
      for (const f of optArray(node.from, "from")) from(f, scope, ctx, d);
      optExpr(node.where, scope, ctx, d);
      for (const e of optArray(node.groupBy, "groupBy")) expr(e, scope, ctx, d);
      optExpr(node.having, scope, ctx, d);
      orderBy(node.orderBy, scope, ctx, d);
      if (Array.isArray(node.distinct)) for (const e of node.distinct) expr(e, scope, ctx, d);
      if (node.limit !== undefined && node.limit !== null) {
        const lim = asNode(node.limit, "limit");
        only(lim, ["limit", "offset"], "LIMIT");
        optExpr(lim.limit, scope, ctx, d);
        optExpr(lim.offset, scope, ctx, d);
      }
      return;
    }
    case "union":
    case "union all":
      only(node, ["type", "left", "right"], "UNION");
      select(node.left, scope, ctx, d, nested);
      select(node.right, scope, ctx, d, nested);
      return;
    case "values":
      only(node, ["type", "values"], "VALUES");
      for (const row of asArray(node.values, "values")) {
        for (const e of asArray(row, "values row")) expr(e, scope, ctx, d);
      }
      return;
    case "with": {
      only(node, ["type", "bind", "in"], "WITH");
      // Postgres lets each CTE see only the ones before it; the body sees all of them.
      const visible = new Set(scope);
      for (const b of asArray(node.bind, "WITH bindings")) {
        const bind = asNode(b, "WITH binding");
        only(bind, ["alias", "statement"], "WITH binding");
        const alias = asNode(bind.alias, "CTE alias");
        only(alias, ["name", "columns"], "CTE alias");
        select(bind.statement, visible, ctx, d, true);
        declareNames(alias.columns, ctx);
        visible.add(str(alias.name, "CTE name"));
      }
      select(node.in, visible, ctx, d, nested);
      return;
    }
    case "with recursive": {
      only(node, ["type", "alias", "columnNames", "bind", "in"], "WITH RECURSIVE");
      const alias = asNode(node.alias, "CTE alias");
      only(alias, ["name"], "CTE alias");
      declareNames(node.columnNames, ctx);
      if (stringPieces(node.bind) > 0) {
        reject("string_growth", "string concatenation is not allowed in a recursive CTE");
      }
      const visible = new Set(scope).add(str(alias.name, "CTE name"));
      select(node.bind, visible, ctx, d, true);
      select(node.in, visible, ctx, d, nested);
      return;
    }
  }
}

function declareColumn(col: Node, ctx: Ctx): void {
  if (isNode(col.alias)) {
    if (typeof col.alias.name === "string") ctx.declared.add(col.alias.name);
    return;
  }
  // Unaliased: Postgres names the output column after a plain reference or a function call.
  const e = col.expr;
  if (isNode(e) && e.type === "ref" && e.table === undefined && typeof e.name === "string") {
    ctx.declared.add(e.name);
  }
  if (isNode(e) && e.type === "call" && isNode(e.function) && typeof e.function.name === "string") {
    ctx.declared.add(e.function.name);
  }
}

function declareNames(v: unknown, ctx: Ctx): void {
  for (const n of optArray(v, "column names")) {
    if (isNode(n) && typeof n.name === "string") ctx.declared.add(n.name);
  }
}

function orderBy(v: unknown, scope: Scope, ctx: Ctx, depth: number): void {
  for (const o of optArray(v, "orderBy")) {
    const ob = asNode(o, "ORDER BY item");
    only(ob, ["by", "order", "nulls"], "ORDER BY item");
    expr(ob.by, scope, ctx, depth);
  }
}

function from(nodeIn: unknown, scope: Scope, ctx: Ctx, depth: number): void {
  checkDepth(depth);
  const node = asNode(nodeIn, "FROM item");
  switch (node.type) {
    case "table": {
      only(node, ["type", "name", "lateral", "join"], "table reference");
      const name = asNode(node.name, "table name");
      only(name, ["name", "schema", "alias", "columnNames"], "table name");
      declareNames(name.columnNames, ctx);
      const rel = str(name.name, "table name");
      if (name.schema === undefined) {
        if (!scope.has(rel)) {
          reject(
            "relation_not_allowed",
            `relation "${rel}" must be schema-qualified as ${ANALYTICS_SCHEMA}.<view>`,
          );
        }
      } else {
        const schema = str(name.schema, "schema name");
        if (schema !== ANALYTICS_SCHEMA || !VIEWS.has(rel)) {
          reject(
            "relation_not_allowed",
            `relation "${schema}"."${rel}" is not an allowed ${ANALYTICS_SCHEMA} view`,
          );
        }
        ctx.relations.add(rel);
      }
      join(node.join, scope, ctx, depth);
      return;
    }
    case "statement":
      only(
        node,
        ["type", "statement", "alias", "lateral", "columnNames", "db", "join"],
        "subquery in FROM",
      );
      declareNames(node.columnNames, ctx);
      select(node.statement, scope, ctx, depth + 1, true);
      join(node.join, scope, ctx, depth);
      return;
    case "call":
      reject("relation_not_allowed", "functions in FROM are not allowed");
      return;
    default:
      reject("unsupported_node", "unsupported FROM item");
  }
}

function join(v: unknown, scope: Scope, ctx: Ctx, depth: number): void {
  if (v === undefined || v === null) return;
  const j = asNode(v, "join");
  only(j, ["type", "on", "using"], "join");
  optExpr(j.on, scope, ctx, depth);
}

// Expressions --------------------------------------------------------------------------------

function optExpr(v: unknown, scope: Scope, ctx: Ctx, depth: number): void {
  if (v !== undefined && v !== null) expr(v, scope, ctx, depth);
}

function dataType(v: unknown): void {
  const t = asNode(v, "type");
  if (t.kind === "array") {
    only(t, ["kind", "arrayOf"], "array type");
    dataType(t.arrayOf);
    return;
  }
  only(t, ["name", "schema", "doubleQuoted", "config"], "type");
  const name = str(t.name, "type name");
  if (t.schema !== undefined || t.doubleQuoted || !CAST_TYPES.has(name)) {
    reject("type_not_allowed", `type "${name}" is not allowed`);
  }
}

function expr(nodeIn: unknown, scope: Scope, ctx: Ctx, depth: number): void {
  checkDepth(depth);
  const node = asNode(nodeIn, "expression");
  const type = str(node.type, "expression type");
  const d = depth + 1;
  const sub = (e: unknown) => expr(e, scope, ctx, d);
  switch (type) {
    case "select":
    case "union":
    case "union all":
    case "values":
    case "with":
    case "with recursive":
      select(node, scope, ctx, d, true);
      return;
    case "ref": {
      only(node, ["type", "name", "table"], "column reference");
      const refName = str(node.name, "column name");
      if (node.table === undefined && BLOCKED_REFS.has(refName)) {
        reject("function_not_allowed", `"${refName}" is not allowed`);
      }
      if (node.table !== undefined && refName !== "*") ctx.qualified.add(refName);
      if (node.table !== undefined) {
        const t = asNode(node.table, "table qualifier");
        only(t, ["name", "schema"], "table qualifier");
        if (t.schema !== undefined && t.schema !== ANALYTICS_SCHEMA) {
          reject("relation_not_allowed", "column qualified with a non-analytics schema");
        }
      }
      return;
    }
    case "null":
      return;
    case "integer":
    case "numeric":
    case "string":
    case "boolean":
      only(node, ["type", "value"], type);
      return;
    case "constant":
      only(node, ["type", "dataType", "value"], "typed literal");
      dataType(node.dataType);
      return;
    case "keyword": {
      only(node, ["type", "keyword"], "keyword");
      const k = str(node.keyword, "keyword");
      if (!KEYWORDS.has(k)) reject("function_not_allowed", `keyword "${k}" is not allowed`);
      return;
    }
    case "list":
    case "array":
      only(node, ["type", "expressions"], type);
      for (const e of asArray(node.expressions, "list")) sub(e);
      return;
    case "array select":
      reject("unsupported_node", "ARRAY(SELECT ...) is not allowed; return rows instead");
      return;
    case "extract":
      only(node, ["type", "field", "from"], "EXTRACT");
      str(asNode(node.field, "field").name, "field");
      sub(node.from);
      return;
    case "member":
      only(node, ["type", "operand", "op", "member"], "member access");
      sub(node.operand);
      return;
    case "arrayIndex":
      only(node, ["type", "array", "index"], "array index");
      sub(node.array);
      sub(node.index);
      return;
    case "case":
      only(node, ["type", "value", "whens", "else"], "CASE");
      optExpr(node.value, scope, ctx, d);
      for (const w of asArray(node.whens, "WHEN list")) {
        const when = asNode(w, "WHEN");
        only(when, ["when", "value"], "WHEN");
        sub(when.when);
        sub(when.value);
      }
      optExpr(node.else, scope, ctx, d);
      return;
    case "binary":
      only(node, ["type", "left", "right", "op", "opSchema"], "operator");
      if (node.opSchema !== undefined) reject("unsupported_node", "qualified operators");
      sub(node.left);
      sub(node.right);
      return;
    case "unary":
      only(node, ["type", "operand", "op", "opSchema"], "operator");
      if (node.opSchema !== undefined) reject("unsupported_node", "qualified operators");
      sub(node.operand);
      return;
    case "ternary":
      only(node, ["type", "value", "lo", "hi", "op"], "BETWEEN");
      sub(node.value);
      sub(node.lo);
      sub(node.hi);
      return;
    case "cast":
      only(node, ["type", "to", "operand"], "cast");
      dataType(node.to);
      sub(node.operand);
      return;
    case "overlay":
      only(node, ["type", "value", "placing", "from", "for"], "OVERLAY");
      sub(node.value);
      sub(node.placing);
      sub(node.from);
      optExpr(node.for, scope, ctx, d);
      return;
    case "substring":
      only(node, ["type", "value", "from", "for"], "SUBSTRING");
      sub(node.value);
      optExpr(node.from, scope, ctx, d);
      optExpr(node.for, scope, ctx, d);
      return;
    case "call": {
      only(
        node,
        ["type", "function", "args", "distinct", "orderBy", "filter", "withinGroup", "over"],
        "function call",
      );
      const fn = asNode(node.function, "function name");
      only(fn, ["name", "schema"], "function name");
      const name = str(fn.name, "function name");
      if (fn.schema !== undefined) {
        reject("schema_qualified_function", `schema-qualified function "${name}" is not allowed`);
      }
      if (!FUNCTIONS.has(name)) {
        reject("function_not_allowed", `function "${name}" is not on the allowlist`);
      }
      for (const a of asArray(node.args, "arguments")) sub(a);
      orderBy(node.orderBy, scope, ctx, d);
      optExpr(node.filter, scope, ctx, d);
      if (node.withinGroup !== undefined && node.withinGroup !== null) {
        orderBy([node.withinGroup], scope, ctx, d);
      }
      if (node.over !== undefined && node.over !== null) {
        const over = asNode(node.over, "OVER");
        only(over, ["partitionBy", "orderBy"], "OVER");
        for (const e of optArray(over.partitionBy, "PARTITION BY")) sub(e);
        orderBy(over.orderBy, scope, ctx, d);
      }
      return;
    }
    default:
      // "parameter" lands here too: placeholders never appear in model-written SQL.
      reject("unsupported_node", `unsupported expression "${type}"`);
  }
}

// Entry point --------------------------------------------------------------------------------

/** Canonical form for comparing ASTs: no locations, keys sorted (toSql can reorder them). */
function strip(ast: unknown): string {
  return JSON.stringify(ast, (k, v: unknown) => {
    if (k === "_location") return undefined;
    if (isNode(v))
      return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)));
    return v;
  });
}

/**
 * Bounds string growth: nested `concat`, `||` and `overlay` can build a cell far larger than the
 * executor's cap before it is applied. Every piece they join counts once across the whole
 * statement (`||` and `overlay` join two), so doubling tricks such as
 * `concat(concat(a, a), concat(a, a))` nested a few levels deep are rejected.
 */
function stringPieces(node: unknown, depth = 0): number {
  if (depth > MAX_AST_DEPTH * 4 || node === null || typeof node !== "object") return 0;
  if (Array.isArray(node)) return node.reduce<number>((n, x) => n + stringPieces(x, depth + 1), 0);
  const n = node as Node;
  let total = 0;
  if (n.type === "call" && isNode(n.function)) {
    if (n.function.name === "concat") total += Array.isArray(n.args) ? n.args.length : 1;
  } else if ((n.type === "binary" && n.op === "||") || n.type === "overlay") {
    total += 2;
  }
  for (const [k, v] of Object.entries(n)) {
    if (k !== "_location") total += stringPieces(v, depth + 1);
  }
  return total;
}

function validateStatements(statements: Statement[]): { statement: Statement; ctx: Ctx } {
  if (statements.length === 0) reject("empty", "no statement");
  if (statements.length > 1) reject("multiple_statements", "exactly one statement is allowed");
  const statement = statements[0];
  if (!statement) reject("empty", "no statement");
  const ctx: Ctx = { relations: new Set(), declared: new Set(), qualified: new Set() };
  select(statement, new Set(), ctx, 0, false);
  if (stringPieces(statement) > MAX_STRING_PIECES) {
    reject("string_growth", "too many concatenated strings (concat, ||, overlay) in one query");
  }
  for (const name of ctx.qualified) {
    if (!COLUMNS.has(name) && !ctx.declared.has(name) && !/^column\d+$/.test(name)) {
      reject(
        "function_not_allowed",
        `"${name}" after a qualifier is not a known column (attribute-style function calls are not allowed)`,
      );
    }
  }
  return { statement, ctx };
}

/**
 * Returns the SQL to run, or a rejection with a code and a reason the model can act on. Never
 * throws: any unexpected failure is a rejection (fail closed).
 */
export function guardSelect(sql: string): GuardResult {
  try {
    if (typeof sql !== "string" || sql.trim() === "") reject("empty", "the query is empty");
    if (sql.length > MAX_SQL_LENGTH) {
      reject("too_long", `the query is longer than ${MAX_SQL_LENGTH} characters`);
    }
    if (sql.includes("\0")) reject("parse_error", "the query contains a NUL character");

    let statements: Statement[];
    try {
      statements = parse(sql);
    } catch (e) {
      const first = (e instanceof Error ? e.message : "").split("\n")[0] ?? "";
      reject("parse_error", `the query could not be parsed: ${first.slice(0, 160)}`);
    }
    const { statement, ctx } = validateStatements(statements);

    const inner = toSql.statement(statement);
    // Round trip: the serialized SQL must parse to the identical AST and pass validation again.
    let reparsed: Statement[];
    try {
      reparsed = parse(inner);
    } catch {
      reject("serialization_mismatch", "the serialized query could not be re-parsed");
    }
    validateStatements(reparsed);
    if (strip(reparsed[0]) !== strip(statement)) {
      reject("serialization_mismatch", "the serialized query differs from the parsed query");
    }

    return {
      ok: true,
      sql: `SELECT * FROM (${inner}) AS guarded LIMIT ${OUTER_LIMIT}`,
      relations: [...ctx.relations].sort(),
    };
  } catch (e) {
    if (e instanceof Rejection) return { ok: false, code: e.code, reason: e.reason };
    return { ok: false, code: "unsupported_node", reason: "the query could not be validated" };
  }
}
