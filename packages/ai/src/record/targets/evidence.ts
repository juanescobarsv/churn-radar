import { getAccountEvidence } from "../../generation/evidence.js";
import type { RecordTarget } from "../../llm/recorder.js";
import { CURATED } from "../curated.js";
import { openRecordContext, readDatasetChecksum } from "../context.js";

/** `pnpm record --target evidence`: rerank and cited summary for the top 10 at-risk accounts. */
const target: RecordTarget = {
  name: "evidence",
  datasetChecksum: readDatasetChecksum,
  async run({ provider, env }) {
    const ctx = await openRecordContext(env);
    let failed = 0;
    try {
      for (const id of CURATED.accounts) {
        try {
          const ev = await getAccountEvidence(
            { pool: ctx.tools.ro, embeddings: ctx.embeddings, llm: provider },
            id,
            { summarize: true },
          );
          console.log(
            `evidence account:${id}: ${ev.tickets.length} tickets, rerankSkipped=${String(ev.rerankSkipped)}`,
          );
          if (ev.rerankSkipped) failed++;
        } catch (err) {
          failed++;
          console.log(`evidence account:${id}: FAILED ${err instanceof Error ? err.message : err}`);
        }
        await ctx.saveQueries();
      }
    } finally {
      await ctx.close();
    }
    if (failed > 0) throw new Error(`${failed} account evidence run(s) did not complete cleanly`);
  },
};
export default target;
