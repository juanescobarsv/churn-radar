"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { INITIAL_STATE, RUNNING_STATE, type PlaybookState } from "./playbook-state";
import type { PlaybookRequestInput } from "./schema";
import { streamPlaybook } from "./stream-client";

/** Runs one `/api/playbook` request at a time; a new run or unmount aborts the previous one. */
export function usePlaybookStream() {
  const [state, setState] = useState<PlaybookState>(INITIAL_STATE);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const run = useCallback(async (body: PlaybookRequestInput) => {
    controller.current?.abort();
    const c = new AbortController();
    controller.current = c;
    setState(RUNNING_STATE);
    for await (const next of streamPlaybook(body, RUNNING_STATE, { signal: c.signal })) {
      if (c.signal.aborted) return;
      setState(next);
    }
  }, []);

  return { state, run };
}
