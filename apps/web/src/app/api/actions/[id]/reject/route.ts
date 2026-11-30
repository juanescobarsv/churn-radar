import { bad, errorResponse, parseId, readBody } from "@/features/actions/http";
import { RejectRequest } from "@/features/actions/schema";
import { getActionService } from "@/features/actions/server";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const id = parseId((await ctx.params).id);
  if (id === null) return bad("invalid id");
  const body = await readBody(request, RejectRequest);
  if ("error" in body) return body.error;
  try {
    const { actor, reason } = body.data;
    return Response.json({ action: await getActionService().reject(id, actor, reason) });
  } catch (e) {
    return errorResponse(e);
  }
}
