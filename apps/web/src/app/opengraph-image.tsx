import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const alt =
  "Churn Radar: churn risk, ticket search and retention playbooks on synthetic data";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Reads one custom property from the dark theme block of tokens.css (the single source of truth). */
function darkToken(css: string, name: string): string {
  const block = /:root,\s*\[data-theme="dark"\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  const value = new RegExp(`--${name}:\\s*([^;]+);`).exec(block)?.[1];
  if (!value) throw new Error(`token --${name} not found in tokens.css`);
  return value.trim();
}

// Static: rendered once at build time, so reading the file here never runs per request.
export default async function OpengraphImage() {
  const css = await readFile(join(process.cwd(), "src/app/tokens.css"), "utf8");
  const t = (n: string) => darkToken(css, n);
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 72,
        background: t("bg"),
        color: t("text"),
        border: `2px solid ${t("border-strong")}`,
        fontFamily: "sans-serif",
      }}
    >
      <div
        style={{ display: "flex", alignItems: "center", gap: 16, color: t("accent"), fontSize: 30 }}
      >
        <div style={{ width: 20, height: 20, borderRadius: 10, background: t("accent") }} />
        CHURN RADAR
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ fontSize: 76, fontWeight: 600, lineHeight: 1.1 }}>
          Which accounts will churn, and why.
        </div>
        <div style={{ fontSize: 32, color: t("text-2"), maxWidth: 900 }}>
          Calibrated risk scores, ticket search with citations, and retention playbooks.
        </div>
      </div>
      <div
        style={{
          display: "flex",
          alignSelf: "flex-start",
          padding: "8px 18px",
          border: `2px solid ${t("border-strong")}`,
          borderRadius: 6,
          background: t("raised"),
          color: t("text-2"),
          fontSize: 24,
          letterSpacing: 2,
        }}
      >
        SYNTHETIC DATA
      </div>
    </div>,
    size,
  );
}
