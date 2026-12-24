import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SafeMarkdown, ToolCallWaterfall, ticketHref } from "@/components/ai";

function html(text: string, ids: string[] = ["T-01234"]) {
  const { container } = render(<SafeMarkdown text={text} citableIds={ids} />);
  return container;
}

describe("SafeMarkdown", () => {
  it("links a validated citation to the ticket page", () => {
    html("Seen in [T-01234] and T-01234.");
    const links = screen.getAllByRole("link", { name: "T-01234" });
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute("href", "/tickets/1234");
  });

  it("strips an id that was not returned by a tool", () => {
    const c = html("Also [T-99999] says so.");
    expect(c.textContent).not.toContain("T-99999");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("renders a script tag inert", () => {
    const c = html("hi <script>window.__pwned = 1</script> there");
    expect(c.querySelector("script")).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it("renders raw HTML inert, including event handlers", () => {
    const c = html('<b onclick="x()">bold</b> <iframe src="https://evil.test"></iframe>');
    expect(c.querySelector("iframe, b, [onclick]")).toBeNull();
  });

  it("drops a javascript: link", () => {
    const c = html("[click](javascript:alert(1)) and [d](data:text/html;base64,AAAA)");
    expect(c.querySelector("a")).toBeNull();
    expect(c.innerHTML).not.toContain("javascript:");
  });

  it("drops absolute and protocol-relative links, keeps relative ones", () => {
    const c = html("[a](https://evil.test) [b](//evil.test) [c](/tickets/7)");
    const hrefs = [...c.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["/tickets/7"]);
  });

  it("renders a pipe table as a table, with citations linked inside cells", () => {
    const c = html("| Region | Accounts |\n|---|---|\n| emea [T-01234] | 298 |");
    expect(within(screen.getByRole("table")).getAllByRole("columnheader")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "T-01234" })).toHaveAttribute("href", "/tickets/1234");
    expect(c.textContent).not.toContain("|");
  });

  it("does not autolink a bare URL or strike text between single tildes", () => {
    const c = html("see https://evil.test and www.evil.test, ~5% to ~7%");
    expect(c.querySelector("a, del")).toBeNull();
  });

  it("renders a remote image as no image", () => {
    const c = html("![track](https://evil.test/p.png) ![x](/local.png)");
    expect(c.querySelector("img")).toBeNull();
  });

  it("does not let a full-width tag become markup after the citation fold", () => {
    // NFKC folds the full-width angle brackets to real ASCII ones.
    const c = html("＜img src=x onerror=alert(1)＞ ＜script＞alert(1)＜/script＞");
    expect(c.querySelector("img, script, [onerror]")).toBeNull();
  });

  it("does not link a full-width look-alike of a disallowed id", () => {
    const c = html("Ｔ－99999");
    expect(c.textContent).not.toContain("99999");
  });

  it("builds hrefs only for canonical ids", () => {
    expect(ticketHref("T-00042")).toBe("/tickets/42");
    expect(ticketHref("T-1")).toBeNull();
    expect(ticketHref("x")).toBeNull();
  });
});

describe("ToolCallWaterfall", () => {
  it("renders one row per call with status icon, label and duration", () => {
    render(
      <ToolCallWaterfall
        calls={[
          { id: "1", name: "search_tickets", startMs: 0, durationMs: 120, status: "ok" },
          { id: "2", name: "run_sql", startMs: 120, durationMs: 30, status: "rejected" },
        ]}
      />,
    );
    const rows = within(screen.getByRole("list", { name: "Tool calls" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[1]!).getByText("Rejected")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("120 ms")).toBeInTheDocument();
    const bars = screen.getAllByTestId("waterfall-bar");
    expect(bars[1]).toHaveStyle({ left: "80%" });
  });

  it("shows an empty line without calls", () => {
    render(<ToolCallWaterfall calls={[]} />);
    expect(screen.getByText("No tool calls.")).toBeInTheDocument();
  });
});
