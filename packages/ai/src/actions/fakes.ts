import type { Queryable } from "../embeddings/types.js";
import type { ActionProviders } from "./providers.js";

/** Local providers: they write to email_outbox, discount_codes and alert_sink and send nothing. */
export function createFakeProviders(pool: Queryable): ActionProviders {
  return {
    email: {
      async send(req) {
        await pool.query(
          `INSERT INTO email_outbox (action_id, account_id, to_contact, subject, body)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
          [req.actionId, req.accountId, req.to, req.subject, req.body],
        );
        return { ref: `outbox-${req.actionId}` };
      },
    },
    discount: {
      async createCode(req) {
        const code = `${req.codePrefix ?? "SAVE"}${req.percent}-${req.actionId
          .toString(36)
          .toUpperCase()
          .padStart(4, "0")}`;
        await pool.query(
          `INSERT INTO discount_codes (action_id, account_id, code, percent, months)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
          [req.actionId, req.accountId, code, req.percent, req.months],
        );
        const { rows } = await pool.query<{ code: string }>(
          "SELECT code FROM discount_codes WHERE action_id = $1",
          [req.actionId],
        );
        return { code: rows[0]?.code ?? code };
      },
    },
    alert: {
      async notify(req) {
        await pool.query(
          `INSERT INTO alert_sink (action_id, account_id, channel, summary, severity)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
          [req.actionId, req.accountId, req.channel, req.summary, req.severity],
        );
        return { ref: `alert-${req.actionId}` };
      },
    },
  };
}
