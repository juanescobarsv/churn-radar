import { bad, errorResponse, parseId, readBody } from "@/features/actions/http";
import { ApproveRequest } from "@/features/actions/schema";
import { getActionService } from "@/features/actions/server";

export const dynamic = "force-dynamic";

/** Approves and executes. Repeating the call returns the same row without a second execution. */
export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const id = parseId((await ctx.params).id);
  if (id === null) return bad("invalid id");
  const body = await readBody(request, ApproveRequest);
  if ("error" in body) return body.error;
  try {
    return Response.json({ action: await getActionService().approve(id, body.data.actor) });
  } catch (e) {
    return errorResponse(e);
  }
}
