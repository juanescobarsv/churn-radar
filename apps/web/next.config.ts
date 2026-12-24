import type { NextConfig } from "next";
import { loadRootEnv } from "./src/lib/root-env";

// The README keeps one `.env` at the repo root; Next itself only reads apps/web. This file is
// evaluated by `next dev`, `next build` and `next start`, so all three see the root env.
loadRootEnv();

// Heavy native/ML dependencies are loaded at runtime by the server only, never bundled or traced
// into the serverless output (the deployed demo replays recordings and precomputed embeddings).
// Paths are resolved from apps/web, so the pnpm store lives two levels up.
const untraced = [
  "../../node_modules/.pnpm/@huggingface+transformers*/**/*",
  "../../node_modules/.pnpm/onnxruntime-*/**/*",
  "../../node_modules/.pnpm/sharp*/**/*",
  "../../node_modules/.pnpm/@img+sharp*/**/*",
];

// No script-src: Next's inline bootstrap scripts would need a per-request nonce.
const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
  },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["pg", "@huggingface/transformers", "onnxruntime-node"],
  outputFileTracingExcludes: { "/*": untraced },
  async headers() {
    // Private deployments are never indexed. The public demo deployment is indexable.
    const robots =
      process.env.PUBLIC_DEMO === "1" ? [] : [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];
    return [{ source: "/:path*", headers: [...securityHeaders, ...robots] }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
