import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { parseTicketId } from "./data";
import { TicketView, type TicketRecord } from "./TicketView";

const ticket: TicketRecord = {
  id: 1234,
  subject: "Export fails <img src=x onerror=alert(1)>",
  body: "Line one\n<script>window.__pwned = 1</script>\n[link](javascript:alert(1)) **not bold**",
  channel: "email",
  priority: "high",
  status: "open",
  createdAt: new Date("2026-03-05T23:30:00Z"),
  accountId: 42,
  accountName: "Acme Co",
};

describe("TicketView", () => {
  it("shows id, subject, date and an account link", () => {
    render(<TicketView ticket={ticket} />);
    expect(screen.getByText("T-01234")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Export fails");
    expect(screen.getByText("2026-03-05")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Acme Co" })).toHaveAttribute("href", "/accounts/42");
  });

  it("escapes ticket text: no markup, no markdown, no links from the body", () => {
    const { container } = render(<TicketView ticket={ticket} />);
    expect(container.querySelector("script, img, strong, [onerror]")).toBeNull();
    expect(container.textContent).toContain("<script>window.__pwned = 1</script>");
    expect(container.textContent).toContain("**not bold**");
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });
});

describe("parseTicketId", () => {
  it.each(["1", "1234", "2147483647"])("accepts %s", (raw) => {
    expect(parseTicketId(raw)).toBe(Number(raw));
  });
  it.each(["0", "-1", "abc", "1e3", "12.5", "", "2147483648", "99999999999", "0x10", " 5"])(
    "rejects %j",
    (raw) => {
      expect(parseTicketId(raw)).toBeNull();
    },
  );
});
