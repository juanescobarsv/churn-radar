export const NAV_ITEMS = [
  { href: "/", label: "Dashboard", keys: ["G", "D"] },
  { href: "/ask", label: "Ask", keys: ["G", "A"] },
  { href: "/actions", label: "Actions", keys: ["G", "C"] },
  { href: "/evals", label: "Evals", keys: ["G", "E"] },
] as const;

export function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
