import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

import { QueueList } from "./ActionsView";
import { ProposeActionsPanel } from "./ProposeActionsPanel";
import type { ActionView } from "./schema";

const action = {
  id: 7,
  accountId: 1,
  accountName: "Acme",
  kind: "email",
  status: "proposed",
  payload: { to_contact: "a@example.com", subject: "Hi", body: "Body" },
  proposedBy: "ai",
  createdAt: "2026-01-01T00:00:00.000Z",
} as unknown as ActionView;

describe("actions in demo mode", () => {
  it("disables approve, edit and reject and explains why", () => {
    render(<QueueList actions={[action]} demo />);
    for (const id of ["approve", "edit", "reject"]) {
      expect(screen.getByTestId(id)).toBeDisabled();
    }
    expect(screen.getByTestId("demo-readonly-note")).toHaveTextContent("Read-only");
  });

  it("keeps them enabled with the mode off", () => {
    render(<QueueList actions={[action]} />);
    for (const id of ["approve", "edit", "reject"]) {
      expect(screen.getByTestId(id)).toBeEnabled();
    }
    expect(screen.queryByTestId("demo-readonly-note")).toBeNull();
  });

  it("does not send a demo visitor to a disabled button when the queue is empty", () => {
    render(<QueueList actions={[]} demo />);
    expect(screen.getByText(/disabled in this read-only demo/)).toBeInTheDocument();
  });

  it("disables Propose actions in demo mode only", () => {
    const { unmount } = render(<ProposeActionsPanel accountId={1} actions={[]} demo />);
    expect(screen.getByTestId("propose")).toBeDisabled();
    expect(screen.getByTestId("demo-readonly-note")).toBeInTheDocument();
    unmount();
    render(<ProposeActionsPanel accountId={1} actions={[]} />);
    expect(screen.getByTestId("propose")).toBeEnabled();
  });
});
