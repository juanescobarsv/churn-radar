import { generatePlaybook } from "../../generation/playbook.js";
import type { RecordTarget } from "../../llm/recorder.js";
import { CURATED } from "../curated.js";
import { openRecordContext, readDatasetChecksum } from "../context.js";
import { accountPlaybookInput, segmentPlaybookInput } from "../inputs.js";

/** `pnpm record --target playbook`: the top 10 at-risk accounts and 3 segments. */
const target: RecordTarget = {
  name: "playbook",
  datasetChecksum: readDatasetChecksum,
  async run({ provider, env }) {
    const ctx = await openRecordContext(env);
    let failed = 0;
    try {
      const jobs: { label: string; input: () => ReturnType<typeof accountPlaybookInput> }[] = [
        ...CURATED.accounts.map((id) => ({
          label: `account:${id}`,
          input: () => accountPlaybookInput(ctx.tools, id),
        })),
        ...CURATED.segments.map((key) => ({
          label: `segment:${key}`,
          input: () => segmentPlaybookInput(ctx.tools, key),
        })),
      ];
      for (const job of jobs) {
        try {
          const pb = await generatePlaybook(provider, await job.input());
          console.log(`playbook ${job.label}: ${pb.actions.length} actions`);
        } catch (err) {
          failed++;
          console.log(`playbook ${job.label}: FAILED ${err instanceof Error ? err.message : err}`);
        }
        await ctx.saveQueries();
      }
    } finally {
      await ctx.close();
    }
    if (failed > 0) throw new Error(`${failed} playbook(s) did not complete`);
  },
};
export default target;
