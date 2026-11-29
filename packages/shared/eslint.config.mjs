import js from "@eslint/js";
import tseslint from "typescript-eslint";

// Dependency direction: shared <- db <- ai <- data (docs/architecture.md section 3).
const forbidden = ["@churn/db", "@churn/ai", "@churn/data"];

export default tseslint.config(
  { ignores: ["dist/**", "coverage/**"] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ["src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: forbidden.map((name) => ({
            group: [name, `${name}/*`],
            message: `shared must not import ${name} (shared <- db <- ai <- data).`,
          })),
        },
      ],
    },
  },
);
