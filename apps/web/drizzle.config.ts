import { defineConfig } from "drizzle-kit";
import { loadRootEnv } from "./src/lib/root-env";

loadRootEnv();

// Schema and migrations live in packages/db (architecture section 3).
export default defineConfig({
  schema: "../../packages/db/src/schema.ts",
  out: "../../packages/db/drizzle",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
});
