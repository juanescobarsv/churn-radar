import { runAsk } from "../../ask/run.js";
import type { RecordTarget } from "../../llm/recorder.js";
import { CURATED } from "../curated.js";
import { openRecordContext, readDatasetChecksum } from "../context.js";

/** `pnpm record --target ask`: runs every curated question through the loop with a live provider. */
const target: RecordTarget = {
  name: "ask",
  datasetChecksum: readDatasetChecksum,
  async run({ provider, env }) {
    const ctx = await openRecordContext(env);
    let failed = 0;
    try {
      // RECORD_ONLY=growth-churn,drop-table records a subset (useful after a usage limit).
      const only = env.RECORD_ONLY?.split(",").filter(Boolean);
      for (const q of CURATED.ask.filter((c) => !only || only.includes(c.id))) {
        const started = Date.now();
        let outcome = "no done event";
        for await (const e of runAsk({ llm: provider, tools: ctx.tools }, q.question)) {
          if (e.type === "error") outcome = `error ${e.code}: ${e.message}`;
          if (e.type === "done") {
            outcome = `ok, ${e.usage.toolCalls} tool calls, refusal=${String(e.refusal)}`;
          }
        }
        if (!outcome.startsWith("ok")) failed++;
        console.log(`ask ${q.id}: ${outcome} (${Math.round((Date.now() - started) / 1000)}s)`);
        await ctx.saveQueries();
      }
    } finally {
      await ctx.close();
    }
    if (failed > 0) throw new Error(`${failed} curated question(s) did not complete`);
  },
};
export default target;
