import { validateCitations } from "@churn/shared/citations";
import type { ComponentProps } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

type Props = {
  /** Model output. Untrusted. */
  text: string;
  /** Ticket ids (`T-01234`) the model may cite; every other id is stripped before rendering. */
  citableIds: Iterable<string>;
  className?: string;
};

const TICKET_REF = /(?<![A-Za-z0-9])\[?(T-\d+)\]?/g;

/** `T-01234` to `/tickets/1234`, or null when the id is not canonical. */
export function ticketHref(id: string): string | null {
  const m = /^T-(\d{5,})$/.exec(id);
  if (!m?.[1]) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) ? `/tickets/${n}` : null;
}

/** A relative, same-origin path: starts with one slash, never `//` or a scheme. */
export function isRelativeHref(href: string | undefined): href is string {
  return !!href && /^\/(?![/\\])/.test(href) && !/[\u0000-\u001F]/.test(href);
}

const components: Components = {
  a({ href, children }: ComponentProps<"a">) {
    if (!isRelativeHref(href)) return <span>{children}</span>;
    return (
      <a href={href} className="font-mono text-accent underline underline-offset-2">
        {children}
      </a>
    );
  },
  // No images, ever: they would fetch a remote URL on render. Show the alt text instead.
  img({ alt }: ComponentProps<"img">) {
    return alt ? <span>{alt}</span> : null;
  },
  h1: ({ children }) => <p className="text-h2 font-semibold">{children}</p>,
  h2: ({ children }) => <p className="text-h2 font-semibold">{children}</p>,
  h3: ({ children }) => <p className="font-semibold">{children}</p>,
  h4: ({ children }) => <p className="font-semibold">{children}</p>,
  h5: ({ children }) => <p className="font-semibold">{children}</p>,
  h6: ({ children }) => <p className="font-semibold">{children}</p>,
  ul: ({ children }) => <ul className="list-disc pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal pl-5">{children}</ol>,
  code: ({ children }) => <code className="font-mono text-label">{children}</code>,
  table: ({ children }) => (
    // Wide tables scroll inside this region, so it must be reachable by keyboard.
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Answer table">
      <table className="w-full border-collapse text-left">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th scope="col" className="border-b border-border-strong px-2 py-1 font-semibold">
      {children}
    </th>
  ),
  td: ({ children }) => <td className="border-b border-border px-2 py-1">{children}</td>,
  pre: ({ children }) => (
    <pre className="overflow-x-auto rounded-tag border border-border bg-raised p-2">{children}</pre>
  ),
};

/**
 * Renders model output as markdown. Order matters: citations are validated first (that fold is
 * NFKC, so a full-width tag becomes real markup), then ids are linked, then react-markdown
 * renders with raw HTML skipped, images dropped and only relative links kept.
 */
export function SafeMarkdown({ text, citableIds, className }: Props) {
  const { text: validated, valid } = validateCitations(text, citableIds);
  const linkable = new Set(valid);
  const linked = validated.replace(TICKET_REF, (match, id: string) => {
    const href = linkable.has(id) ? ticketHref(id) : null;
    return href ? `[${id}](${href})` : match;
  });
  return (
    <div className={className ?? "flex flex-col gap-2 text-text"}>
      <Markdown
        remarkPlugins={[[remarkGfm, { singleTilde: false }]]}
        skipHtml
        disallowedElements={["img", "iframe", "script", "style", "object", "embed"]}
        unwrapDisallowed
        urlTransform={(url) => (isRelativeHref(url) ? url : "")}
        components={components}
      >
        {linked}
      </Markdown>
    </div>
  );
}
