import type { ReactNode } from "react";

type EmptyStateProps = { title: string; description?: ReactNode; action?: ReactNode };

export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
      <p className="text-h2 font-medium text-text">{title}</p>
      {description ? <p className="max-w-md text-text-2">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
