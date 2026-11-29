// Placeholder (T03). CLI entrypoints load the repo-root .env before touching the environment.
import { loadRootEnv } from "../src/lib/root-env";

loadRootEnv();
console.log("db-setup: not implemented (T03)");
