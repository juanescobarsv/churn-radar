import type { ReactNode } from "react";
import { Badge } from "./Badge";

type ErrorStateProps = { title: string; description?: ReactNode; action?: ReactNode };

export function ErrorState({ title, description, action }: ErrorStateProps) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-4 py-12 text-center">
      <Badge tone="critical">Error</Badge>
      <p className="text-h2 font-medium text-text">{title}</p>
      {description ? <p className="max-w-md text-text-2">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
