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

const nextConfig: NextConfig = {
  serverExternalPackages: ["pg", "@huggingface/transformers", "onnxruntime-node"],
  outputFileTracingExcludes: { "/*": untraced },
  async headers() {
    // Private deployments are never indexed. The public demo deployment is indexable.
    if (process.env.PUBLIC_DEMO === "1") return [];
    return [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }];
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
