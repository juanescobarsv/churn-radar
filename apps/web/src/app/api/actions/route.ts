import { bad, errorResponse } from "@/features/actions/http";
import { QueueStatus } from "@/features/actions/schema";
import { listActions } from "@/features/actions/server";

export const dynamic = "force-dynamic";

/** Queue listing. Optional `?status=` and `?accountId=`. */
export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const status = QueueStatus.safeParse(params.get("status") ?? "all");
  if (!status.success) return bad("invalid status");
  const rawAccount = params.get("accountId");
  const accountId = rawAccount === null ? undefined : Number(rawAccount);
  if (accountId !== undefined && !Number.isInteger(accountId)) return bad("invalid accountId");
  try {
    return Response.json({ actions: await listActions({ status: status.data, accountId }) });
  } catch (e) {
    return errorResponse(e);
  }
}
