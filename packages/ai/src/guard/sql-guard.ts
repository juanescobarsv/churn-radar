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
  ANALYTICS_SCHEMA,
  BLOCKED_REF_NAMES,
  ANALYTICS_VIEWS,
  MAX_AST_DEPTH,
  MAX_IDENTIFIER_BYTES,
  MAX_SQL_LENGTH,
  MAX_STRING_PIECES,
  OUTER_LIMIT,
  VIEW_COLUMNS,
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
type Columns = ReadonlySet<string>;
/** The FROM items of one SELECT, by the name a qualifier uses, inside the enclosing SELECTs. */
interface Level {
  items: Map<string, Columns[]>;
  outer: Level | null;
}
interface Scope {
  /** CTEs in view and the columns each returns. */
  ctes: ReadonlyMap<string, Columns>;
  level: Level | null;
}
interface Ctx {
  relations: Set<string>;
}

const FUNCTIONS: ReadonlySet<string> = new Set(ALLOWED_FUNCTIONS);
const CAST_TYPES: ReadonlySet<string> = new Set(ALLOWED_CAST_TYPES);
const KEYWORDS: ReadonlySet<string> = new Set(ALLOWED_KEYWORDS);
const VIEWS: ReadonlySet<string> = new Set(ANALYTICS_VIEWS);
const COLUMNS: ReadonlyMap<string, Columns> = new Map(
  Object.entries(VIEW_COLUMNS).map(([view, columns]) => [view, new Set(columns)]),
);
const NO_COLUMNS: Columns = new Set();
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

// Names --------------------------------------------------------------------------------------

/** Every relation in view under `name`, at any level. */
function bindings(level: Level | null, name: string): Columns[] {
  const out: Columns[] = [];
  for (let l = level; l !== null; l = l.outer) out.push(...(l.items.get(name) ?? []));
  return out;
}

/**
 * The columns `qualifier.<name>` can mean. When a name is reused by an enclosing SELECT, only what
 * every candidate has counts, so the answer never depends on which one Postgres picks.
 */
function columnsOf(level: Level | null, qualifier: string): Columns | null {
  const [first, ...rest] = bindings(level, qualifier);
  if (!first) return null;
  return new Set([...first].filter((c) => rest.every((r) => r.has(c))));
}

/** The name Postgres gives an unaliased output column, or null when the guard does not track it. */
function outputName(e: unknown): string | null {
  if (!isNode(e)) return null;
  if (e.type === "ref") return typeof e.name === "string" ? e.name : null;
  if (e.type === "cast") return outputName(e.operand);
  if (e.type === "call" && isNode(e.function)) {
    return typeof e.function.name === "string" ? e.function.name : null;
  }
  return null;
}

function names(v: unknown): Columns | null {
  const list = optArray(v, "column names");
  if (list.length === 0) return null;
  return new Set(list.map((n) => str(asNode(n, "column name").name, "column name")));
}

// Statements ---------------------------------------------------------------------------------

/** Checks a query and returns the names of its output columns. */
function select(
  nodeIn: unknown,
  outerScope: Scope,
  ctx: Ctx,
  depth: number,
  nested: boolean,
): Columns {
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
      // FROM first: the other clauses are checked against the relations it brings into view.
      const level: Level = { items: new Map(), outer: outerScope.level };
      const scope: Scope = { ctes: outerScope.ctes, level };
      for (const f of optArray(node.from, "from")) from(f, outerScope, scope, ctx, d);
      const columns = new Set<string>();
      for (const c of optArray(node.columns, "columns")) {
        const col = asNode(c, "column");
        only(col, ["expr", "alias"], "column");
        const star = starOf(col.expr);
        if (star) {
          for (const n of star.all ? allColumns(level) : (columnsOf(level, star.table) ?? [])) {
            columns.add(n);
          }
          continue;
        }
        expr(col.expr, scope, ctx, d);
        const alias = isNode(col.alias) ? col.alias.name : outputName(col.expr);
        if (typeof alias === "string") columns.add(alias);
      }
      optExpr(node.where, scope, ctx, d);
      for (const e of optArray(node.groupBy, "groupBy")) sortKey(e, columns, scope, ctx, d);
      optExpr(node.having, scope, ctx, d);
      orderBy(node.orderBy, scope, ctx, d, columns);
      if (Array.isArray(node.distinct)) {
        for (const e of node.distinct) sortKey(e, columns, scope, ctx, d);
      }
      if (node.limit !== undefined && node.limit !== null) {
        const lim = asNode(node.limit, "limit");
        only(lim, ["limit", "offset"], "LIMIT");
        optExpr(lim.limit, scope, ctx, d);
        optExpr(lim.offset, scope, ctx, d);
      }
      return columns;
    }
    case "union":
    case "union all": {
      only(node, ["type", "left", "right"], "UNION");
      const columns = select(node.left, outerScope, ctx, d, nested);
      select(node.right, outerScope, ctx, d, nested);
      return columns;
    }
    case "values": {
      only(node, ["type", "values"], "VALUES");
      const columns = new Set<string>();
      for (const row of asArray(node.values, "values")) {
        for (const [i, e] of asArray(row, "values row").entries()) {
          expr(e, outerScope, ctx, d);
          columns.add(`column${i + 1}`);
        }
      }
      return columns;
    }
    case "with": {
      only(node, ["type", "bind", "in"], "WITH");
      // Postgres lets each CTE see only the ones before it; the body sees all of them.
      const ctes = new Map(outerScope.ctes);
      const visible: Scope = { ctes, level: outerScope.level };
      for (const b of asArray(node.bind, "WITH bindings")) {
        const bind = asNode(b, "WITH binding");
        only(bind, ["alias", "statement"], "WITH binding");
        const alias = asNode(bind.alias, "CTE alias");
        only(alias, ["name", "columns"], "CTE alias");
        const columns = select(bind.statement, visible, ctx, d, true);
        ctes.set(str(alias.name, "CTE name"), names(alias.columns) ?? columns);
      }
      return select(node.in, visible, ctx, d, nested);
    }
    case "with recursive": {
      only(node, ["type", "alias", "columnNames", "bind", "in"], "WITH RECURSIVE");
      const alias = asNode(node.alias, "CTE alias");
      only(alias, ["name"], "CTE alias");
      if (stringPieces(node.bind) > 0) {
        reject("string_growth", "building strings or arrays is not allowed in a recursive CTE");
      }
      const name = str(alias.name, "CTE name");
      const within = (columns: Columns): Scope => ({
        ctes: new Map(outerScope.ctes).set(name, columns),
        level: outerScope.level,
      });
      const bind = asNode(node.bind, "recursive CTE");
      let columns = names(node.columnNames);
      if (bind.type === "union" || bind.type === "union all") {
        // The first arm names the columns and cannot refer to the CTE itself.
        only(bind, ["type", "left", "right"], "UNION");
        const first = select(bind.left, within(NO_COLUMNS), ctx, d + 1, true);
        columns ??= first;
        select(bind.right, within(columns), ctx, d + 1, true);
      } else {
        const all = select(bind, within(NO_COLUMNS), ctx, d, true);
        columns ??= all;
      }
      return select(node.in, within(columns), ctx, d, nested);
    }
  }
  reject("not_select", `${type} is not a SELECT`);
}

/** `*` or `x.*` as a whole select-list item; anywhere else it would stand for an entire row. */
function starOf(e: unknown): { all: true } | { all: false; table: string } | null {
  if (!isNode(e) || e.type !== "ref" || e.name !== "*") return null;
  only(e, ["type", "name", "table"], "column reference");
  if (e.table === undefined) return { all: true };
  return { all: false, table: qualifier(e.table) };
}

function allColumns(level: Level): string[] {
  return [...level.items.values()].flat().flatMap((c) => [...c]);
}

/** Checks a table qualifier and returns the relation name it uses. */
function qualifier(v: unknown): string {
  const t = asNode(v, "table qualifier");
  only(t, ["name", "schema"], "table qualifier");
  if (t.schema !== undefined && t.schema !== ANALYTICS_SCHEMA) {
    reject("relation_not_allowed", "column qualified with a non-analytics schema");
  }
  return str(t.name, "table qualifier");
}

/** ORDER BY, GROUP BY and DISTINCT ON may name an output column, even one named like a relation. */
function sortKey(e: unknown, output: Columns, scope: Scope, ctx: Ctx, depth: number): void {
  if (isNode(e) && e.type === "ref" && e.table === undefined && typeof e.name === "string") {
    if (output.has(e.name) && !BLOCKED_REFS.has(e.name)) {
      only(e, ["type", "name"], "column reference");
      return;
    }
  }
  expr(e, scope, ctx, depth);
}

function orderBy(
  v: unknown,
  scope: Scope,
  ctx: Ctx,
  depth: number,
  output: Columns = NO_COLUMNS,
): void {
  for (const o of optArray(v, "orderBy")) {
    const ob = asNode(o, "ORDER BY item");
    only(ob, ["by", "order", "nulls"], "ORDER BY item");
    sortKey(ob.by, output, scope, ctx, depth);
  }
}

/** `outer` is what the item sees; `scope` is the SELECT it belongs to and gets the new name. */
function from(nodeIn: unknown, outer: Scope, scope: Scope, ctx: Ctx, depth: number): void {
  checkDepth(depth);
  const node = asNode(nodeIn, "FROM item");
  switch (node.type) {
    case "table": {
      only(node, ["type", "name", "lateral", "join"], "table reference");
      const name = asNode(node.name, "table name");
      only(name, ["name", "schema", "alias", "columnNames"], "table name");
      const rel = str(name.name, "table name");
      let columns: Columns | undefined;
      if (name.schema === undefined) {
        columns = scope.ctes.get(rel);
        if (!columns) {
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
        columns = COLUMNS.get(rel);
      }
      bind(scope, name.alias ?? rel, names(name.columnNames) ?? columns ?? NO_COLUMNS);
      join(node.join, scope, ctx, depth);
      return;
    }
    case "statement": {
      only(
        node,
        ["type", "statement", "alias", "lateral", "columnNames", "db", "join"],
        "subquery in FROM",
      );
      // Only a LATERAL subquery sees the items before it.
      const columns = select(node.statement, node.lateral ? scope : outer, ctx, depth + 1, true);
      if (node.alias !== undefined) {
        bind(scope, node.alias, names(node.columnNames) ?? columns);
      }
      join(node.join, scope, ctx, depth);
      return;
    }
    case "call":
      reject("relation_not_allowed", "functions in FROM are not allowed");
      return;
    default:
      reject("unsupported_node", "unsupported FROM item");
  }
}

function bind(scope: Scope, alias: unknown, columns: Columns): void {
  const items = scope.level?.items;
  const name = str(alias, "relation alias");
  items?.set(name, [...(items.get(name) ?? []), columns]);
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
      if (refName === "*") {
        reject("unsupported_node", "* is only allowed in the select list and in count(*)");
      }
      if (node.table === undefined) {
        // A relation name that is not also one of its columns stands for the whole row.
        const columns = columnsOf(scope.level, refName);
        if (columns && !columns.has(refName)) {
          reject("unsupported_node", `"${refName}" is a whole row here; name its columns instead`);
        }
        return;
      }
      const table = qualifier(node.table);
      const viaSchema = isNode(node.table) && node.table.schema !== undefined;
      const columns = viaSchema ? COLUMNS.get(table) : columnsOf(scope.level, table);
      if (!columns?.has(refName)) {
        reject(
          "function_not_allowed",
          `"${refName}" is not a known column of "${table}" (attribute-style function calls are not allowed)`,
        );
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
      for (const a of asArray(node.args, "arguments")) {
        // count(*) and count(x) read no more than whether the row exists.
        const star = name === "count" ? starOf(a) : null;
        const row = name === "count" && isNode(a) && a.type === "ref" && a.table === undefined;
        if (!star && !(row && columnsOf(scope.level, String(a.name)))) sub(a);
      }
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

const LITERALS = new Set(["integer", "numeric", "string", "boolean", "null", "constant"]);
/** An element that is not a literal can hold a whole earlier value, so it counts like `||`. */
const elementPieces = (v: unknown): number =>
  Array.isArray(v) ? 2 * v.filter((e) => !(isNode(e) && LITERALS.has(String(e.type)))).length : 0;

/**
 * Bounds string growth: joined strings, arrays and rows can build a cell far larger than the
 * executor's cap before it is applied. Every piece counts across the whole statement, CTEs
 * included, so growth that repeats over a few levels is rejected. The right side of IN is only
 * compared, never returned, so its list is free.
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
  } else if (n.type === "array" || n.type === "list") {
    total += elementPieces(n.expressions);
  }
  if (n.type === "binary" && (n.op === "IN" || n.op === "NOT IN") && isNode(n.right)) {
    if (n.right.type === "list") total -= elementPieces(n.right.expressions);
  }
  for (const [k, v] of Object.entries(n)) {
    if (k !== "_location") total += stringPieces(v, depth + 1);
  }
  return total;
}

const IDENTIFIER_KEYS = new Set(["name", "alias", "schema", "table"]);

/** The walker compares whole names, so every name must be one that Postgres keeps whole. */
function checkIdentifiers(root: unknown): void {
  const pending: unknown[] = [root];
  while (pending.length > 0) {
    const node = pending.pop();
    if (typeof node !== "object" || node === null) continue;
    for (const [k, v] of Object.entries(node)) {
      if (typeof v !== "string") pending.push(v);
      else if (IDENTIFIER_KEYS.has(k) && Buffer.byteLength(v) > MAX_IDENTIFIER_BYTES) {
        reject("unsupported_node", `names are limited to ${MAX_IDENTIFIER_BYTES} bytes`);
      }
    }
  }
}

function validateStatements(statements: Statement[]): { statement: Statement; ctx: Ctx } {
  if (statements.length === 0) reject("empty", "no statement");
  if (statements.length > 1) reject("multiple_statements", "exactly one statement is allowed");
  const statement = statements[0];
  if (!statement) reject("empty", "no statement");
  checkIdentifiers(statement);
  const ctx: Ctx = { relations: new Set() };
  select(statement, { ctes: new Map(), level: null }, ctx, 0, false);
  if (stringPieces(statement) > MAX_STRING_PIECES) {
    reject(
      "string_growth",
      "too many joined strings, arrays or rows (concat, ||, overlay, ARRAY, row) in one query",
    );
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
