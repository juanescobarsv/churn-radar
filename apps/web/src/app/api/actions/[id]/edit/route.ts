import { bad, errorResponse, parseId, readBody } from "@/features/actions/http";
import { EditRequest } from "@/features/actions/schema";
import { getActionService } from "@/features/actions/server";

export const dynamic = "force-dynamic";

/** Replaces the payload of a proposed action; the service checks it against the schema and policy. */
export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const id = parseId((await ctx.params).id);
  if (id === null) return bad("invalid id");
  const body = await readBody(request, EditRequest);
  if ("error" in body) return body.error;
  try {
    const { actor, payload, reason } = body.data;
    return Response.json({ action: await getActionService().edit(id, payload, actor, reason) });
  } catch (e) {
    return errorResponse(e);
  }
}
