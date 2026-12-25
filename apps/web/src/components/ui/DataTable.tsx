import type { ReactNode } from "react";
import { cn } from "./cn";

export type Column<T> = {
  key: string;
  header: string;
  /** Right-aligned Geist Mono cell for numerals. */
  numeric?: boolean;
  /** Geist Mono for ids and code. */
  mono?: boolean;
  render: (row: T) => ReactNode;
};

type DataTableProps<T> = {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** Names the table and the region it scrolls in. */
  caption: string;
};

export function DataTable<T>({ columns, rows, rowKey, caption }: DataTableProps<T>) {
  return (
    // Wide tables scroll inside this region, so it must be reachable by keyboard.
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full border-collapse text-base">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr className="h-row border-b border-border">
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cn(
                  "px-4 text-label font-medium text-text-2",
                  c.numeric ? "text-right" : "text-left",
                )}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              className="h-row border-b border-border last:border-b-0 hover:bg-raised"
            >
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={cn(
                    "px-4 whitespace-nowrap",
                    c.numeric ? "text-right font-mono tabular-nums" : "text-left",
                    c.mono && "font-mono",
                  )}
                >
                  {c.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
