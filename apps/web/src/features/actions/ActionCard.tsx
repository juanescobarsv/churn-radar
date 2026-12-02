"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { Badge, Button, Tag } from "@/components/ui";
import { approveAction, editAction, rejectAction, type ApiFailure, type ApiResult } from "./client";
import { KIND_LABEL, STATUS_LABEL, STATUS_TONE, fieldLabel, formatWhen } from "./format";
import type { ActionView } from "./schema";

const FIELD_ORDER: Record<string, string[]> = {
  email: ["to_contact", "subject", "body"],
  discount: ["percent", "months", "code_prefix"],
  alert: ["channel", "severity", "summary"],
};
const NUMERIC = new Set(["percent", "months"]);
const LONG = new Set(["body", "summary"]);
const INPUT =
  "min-h-touch w-full rounded-control border border-border-strong bg-raised px-2 py-1 text-base text-text md:min-h-7";

function Payload({ action }: { action: ActionView }) {
  const keys = FIELD_ORDER[action.kind] ?? Object.keys(action.payload);
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1">
      {keys
        .filter((k) => action.payload[k] !== undefined)
        .map((k) => (
          <div key={k} className="contents">
            <dt className="text-label text-text-2">{fieldLabel(k)}</dt>
            <dd className="min-w-0 break-words whitespace-pre-wrap text-text">
              {String(action.payload[k])}
            </dd>
          </div>
        ))}
    </dl>
  );
}

function Failure({ error }: { error: ApiFailure | null }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      data-testid="action-error"
      className="rounded-control border border-critical p-2"
    >
      <p className="text-text">{error.message}</p>
      {error.violations.length > 0 ? (
        <ul className="mt-1 list-disc pl-5 text-text-2">
          {error.violations.map((v) => (
            <li key={v}>{v}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function EditForm({
  action,
  onDone,
  run,
  busy,
}: {
  action: ActionView;
  onDone: () => void;
  busy: boolean;
  run: (fn: () => Promise<ApiResult<unknown>>) => Promise<boolean>;
}) {
  const uid = useId();
  const keys = FIELD_ORDER[action.kind] ?? [];
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(keys.map((k) => [k, String(action.payload[k] ?? "")])),
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    const payload: Record<string, unknown> = {};
    for (const k of keys) {
      const v = values[k] ?? "";
      if (v === "" && k === "code_prefix") continue;
      payload[k] = NUMERIC.has(k) ? Number(v) : v;
    }
    if (await run(() => editAction(action.id, payload))) onDone();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2" data-testid="edit-form">
      {keys.map((k) => {
        const id = `${uid}-${k}`;
        const common = {
          id,
          value: values[k] ?? "",
          onChange: (e: { target: { value: string } }) =>
            setValues((s) => ({ ...s, [k]: e.target.value })),
          className: INPUT,
          "data-testid": `edit-${k}`,
        };
        return (
          <div key={k} className="flex flex-col gap-1">
            <label htmlFor={id} className="text-label text-text-2">
              {fieldLabel(k)}
            </label>
            {k === "severity" ? (
              <select {...common}>
                {["low", "medium", "high"].map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            ) : LONG.has(k) ? (
              <textarea rows={5} {...common} />
            ) : (
              <input type={NUMERIC.has(k) ? "number" : "text"} {...common} />
            )}
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={busy} data-testid="edit-save">
          Save changes
        </Button>
        <Button onClick={onDone} data-testid="edit-cancel">
          Cancel
        </Button>
      </div>
    </form>
  );
}

type Mode = "view" | "edit" | "reject";

export function ActionCard({
  action,
  showAccount = true,
  demo = false,
}: {
  action: ActionView;
  showAccount?: boolean;
  demo?: boolean;
}) {
  const router = useRouter();
  const uid = useId();
  const [mode, setMode] = useState<Mode>("view");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiFailure | null>(null);
  const [reason, setReason] = useState("");

  async function run(fn: () => Promise<ApiResult<unknown>>): Promise<boolean> {
    setBusy(true);
    setError(null);
    const res = await fn();
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return false;
    }
    router.refresh();
    return true;
  }

  const open = action.status === "proposed";
  return (
    <li
      className="flex flex-col gap-3 rounded-panel border border-border bg-surface p-4"
      data-testid="action-card"
      data-action-id={action.id}
      data-status={action.status}
      data-kind={action.kind}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Tag>{KIND_LABEL[action.kind] ?? action.kind}</Tag>
        <Badge tone={STATUS_TONE[action.status] ?? "neutral"}>
          <span data-testid="action-status">{STATUS_LABEL[action.status] ?? action.status}</span>
        </Badge>
        {showAccount ? (
          <Link
            href={`/accounts/${action.accountId}`}
            prefetch={false}
            className="text-accent underline"
          >
            {action.accountName}
          </Link>
        ) : null}
        <span className="ml-auto font-mono text-label text-text-3">
          #{action.id} by {action.proposedBy}, {formatWhen(action.createdAt)}
        </span>
      </div>

      {mode === "edit" ? (
        <EditForm action={action} onDone={() => setMode("view")} run={run} busy={busy} />
      ) : (
        <Payload action={action} />
      )}

      {mode === "reject" ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => rejectAction(action.id, reason))) setMode("view");
          }}
        >
          <label htmlFor={`${uid}-reason`} className="text-label text-text-2">
            Reason for rejecting (required)
          </label>
          <input
            id={`${uid}-reason`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            maxLength={300}
            className={INPUT}
            data-testid="reject-reason"
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={busy} data-testid="reject-confirm">
              Confirm reject
            </Button>
            <Button onClick={() => setMode("view")}>Cancel</Button>
          </div>
        </form>
      ) : null}

      <Failure error={error} />

      {open && mode === "view" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            disabled={busy || demo}
            onClick={() => run(() => approveAction(action.id))}
            data-testid="approve"
          >
            Approve
          </Button>
          <Button disabled={busy || demo} onClick={() => setMode("edit")} data-testid="edit">
            Edit
          </Button>
          <Button disabled={busy || demo} onClick={() => setMode("reject")} data-testid="reject">
            Reject
          </Button>
          {demo ? (
            <span className="text-text-2" data-testid="demo-readonly-note">
              Read-only in the public demo: nothing can be approved, edited or rejected.
            </span>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
