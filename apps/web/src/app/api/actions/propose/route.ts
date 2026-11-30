import { errorResponse, readBody } from "@/features/actions/http";
import { ProposeRequest } from "@/features/actions/schema";
import {
  getActionService,
  getProposalSource,
  loadAccountFacts,
  proposeForAccount,
  utcDay,
} from "@/features/actions/server";

export const dynamic = "force-dynamic";

/** Drafts actions for one account from the proposal source and files them as `agent` proposals. */
export async function POST(request: Request): Promise<Response> {
  const body = await readBody(request, ProposeRequest);
  if ("error" in body) return body.error;
  try {
    const outcomes = await proposeForAccount(body.data.accountId, {
      svc: getActionService(),
      source: getProposalSource(),
      load: loadAccountFacts,
      today: utcDay(),
    });
    return Response.json({ outcomes });
  } catch (e) {
    return errorResponse(e);
  }
}
