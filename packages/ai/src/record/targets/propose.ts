import { draftProposal, PROPOSAL_TOOL_NAMES, type ProposalContext } from "../../actions/propose.js";
import type { RecordTarget } from "../../llm/recorder.js";
import { CURATED } from "../curated.js";
import { openRecordContext, readDatasetChecksum } from "../context.js";
import { accountPlaybookInput } from "../inputs.js";

/** Tools recorded per curated account; the first accounts are the highest-risk ones. */
export const PROPOSE_RECORDED_ACCOUNTS = 3;

/** The contact is not shown to the model, so any placeholder replays the same text. */
export const recordedContact = (accountId: number) => `account-${accountId}@customer.example`;

/** `pnpm record --target propose`: three tools for each of the top curated at-risk accounts. */
const target: RecordTarget = {
  name: "propose",
  datasetChecksum: readDatasetChecksum,
  async run({ provider, env }) {
    const ctx = await openRecordContext(env);
    let failed = 0;
    try {
      for (const id of CURATED.accounts.slice(0, PROPOSE_RECORDED_ACCOUNTS)) {
        const input = await accountPlaybookInput(ctx.tools, id);
        const proposal: ProposalContext = {
          accountId: id,
          plan: input.features.find((f) => f.name === "plan")?.value ?? "unknown",
          segment: input.features.find((f) => f.name === "segment")?.value ?? "unknown",
          probability: input.probability,
          contact: recordedContact(id),
          features: input.features,
          tickets: input.tickets,
        };
        for (const tool of PROPOSAL_TOOL_NAMES) {
          try {
            await draftProposal(provider, tool, proposal);
            console.log(`propose ${tool} account:${id}: ok`);
          } catch (err) {
            failed++;
            console.log(
              `propose ${tool} account:${id}: FAILED ${err instanceof Error ? err.message : err}`,
            );
          }
        }
        await ctx.saveQueries();
      }
    } finally {
      await ctx.close();
    }
    if (failed > 0) throw new Error(`${failed} proposal(s) did not complete`);
  },
};
export default target;
