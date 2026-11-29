import js from "@eslint/js";
import tseslint from "typescript-eslint";

// Dependency direction: shared <- db <- ai <- data <- evals (docs/architecture.md section 4).
// evals sits at the top, so it may import every package; only apps/web/scripts imports it.
export default tseslint.config(
  { ignores: ["dist/**", "coverage/**"] },
  js.configs.recommended,
  ...tseslint.configs.strict,
);
