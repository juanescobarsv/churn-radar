import { bad, errorResponse, parseId } from "@/features/actions/http";
import { getActionDetail } from "@/features/actions/server";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const id = parseId((await ctx.params).id);
  if (id === null) return bad("invalid id");
  try {
    const detail = await getActionDetail(id);
    return detail ? Response.json(detail) : bad("not found", 404);
  } catch (e) {
    return errorResponse(e);
  }
}
