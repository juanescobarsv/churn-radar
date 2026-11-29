"use client";

import { useEffect } from "react";
import { Button, ErrorState } from "@/components/ui";

export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    // Server errors arrive with a digest only; log that, never the message.
    const digest = (error as { digest?: string } | null)?.digest;
    console.error("route error", digest ?? "no digest");
  }, [error]);
  return (
    <ErrorState
      title="Something went wrong"
      description="The page failed to load. Nothing was changed. Try again, and if it keeps failing reload the page."
      action={<Button onClick={() => retry()}>Try again</Button>}
    />
  );
}
