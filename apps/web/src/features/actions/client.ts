import { UI_ACTOR, type ProposeOutcome } from "./schema";

export interface ApiFailure {
  message: string;
  violations: string[];
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiFailure };

async function post<T>(url: string, body: unknown): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return {
      ok: false,
      error: { message: "The request did not reach the server.", violations: [] },
    };
  }
  const json = (await res.json().catch(() => ({}))) as {
    error?: string;
    violations?: { message: string }[];
  } & T;
  if (res.ok) return { ok: true, data: json };
  return {
    ok: false,
    error: {
      message: json.error ?? `Request failed (${res.status}).`,
      violations: (json.violations ?? []).map((v) => v.message),
    },
  };
}

export const approveAction = (id: number) =>
  post<unknown>(`/api/actions/${id}/approve`, { actor: UI_ACTOR });

export const rejectAction = (id: number, reason: string) =>
  post<unknown>(`/api/actions/${id}/reject`, { actor: UI_ACTOR, reason });

export const editAction = (id: number, payload: Record<string, unknown>, reason?: string) =>
  post<unknown>(`/api/actions/${id}/edit`, { actor: UI_ACTOR, payload, reason });

export const proposeActions = (accountId: number) =>
  post<{ outcomes: ProposeOutcome[] }>("/api/actions/propose", { accountId });
