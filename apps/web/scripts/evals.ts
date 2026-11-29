// Placeholder (T18). CLI entrypoints load the repo-root .env before touching the environment.
import { loadRootEnv } from "../src/lib/root-env";

loadRootEnv();
console.log("evals: not implemented (T18)");
