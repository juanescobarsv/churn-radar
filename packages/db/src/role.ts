import pg from "pg";
import { assertReadonlyUrl, READONLY_ROLE } from "./client.js";

/**
 * Sets the `churn_ro` password from the read-only URL. Migration 0001 creates the role without a
 * password so none is ever committed. ALTER ROLE cannot take bind parameters, so the literal is
 * quoted with pg.escapeLiteral. Idempotent. The password is not put in our own error messages, but
 * the statement text contains it, so a server-side log_statement setting could record it.
 */
export async function syncReadonlyPassword(owner: pg.Pool, readonlyUrl: string): Promise<void> {
  assertReadonlyUrl(readonlyUrl);
  const password = decodeURIComponent(new URL(readonlyUrl).password);
  if (password === "") throw new Error(`read-only URL has no password for ${READONLY_ROLE}`);
  if (password.includes("\0")) throw new Error("read-only password contains a NUL byte");
  await owner.query(`ALTER ROLE ${READONLY_ROLE} PASSWORD ${pg.escapeLiteral(password)}`);
}
