// Zero-config demo: `pnpm demo`. Needs Docker and Node only: no API keys, no .env file.
// Starts Postgres 17 + pgvector, migrates, seeds the deterministic synthetic data, builds the app
// and serves the production build with AI_PROVIDER=replay.
import { spawn, spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dbPort = process.env.CHURN_DB_PORT ?? "5434";
const port = process.env.DEMO_PORT ?? "3000";
const env = {
  ...process.env,
  CHURN_DB_PORT: dbPort,
  DATABASE_URL: `postgres://churn:churn@localhost:${dbPort}/churn`,
  DATABASE_URL_READONLY: `postgres://churn_ro:churn_ro@localhost:${dbPort}/churn`,
  DATABASE_URL_TEST: `postgres://churn:churn@localhost:${dbPort}/postgres`,
  DATABASE_URL_TEST_READONLY: `postgres://churn_ro:churn_ro@localhost:${dbPort}/postgres`,
  AI_PROVIDER: "replay",
  EMBEDDING_PROVIDER: "precomputed",
  EMBEDDINGS_FROZEN: "1",
  ANTHROPIC_API_KEY_DEMO: "",
  OTEL_EXPORTER_OTLP_ENDPOINT: "",
};

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12))
  fail(`Node 22.12+ is required (found ${process.versions.node}).`);

const hasPnpm = spawnSync("pnpm", ["--version"], { stdio: "ignore" }).status === 0;
const pnpm = hasPnpm ? ["pnpm"] : ["corepack", "pnpm"];

function fail(msg) {
  console.error(`demo: ${msg}`);
  process.exit(1);
}
function run(label, cmd, args) {
  console.log(`\n==> ${label}`);
  const r = spawnSync(cmd, args, { cwd: root, env, stdio: "inherit" });
  if (r.status !== 0) fail(`step failed: ${label}`);
}
const viaPnpm = (args) => [pnpm[0], [...pnpm.slice(1), ...args]];

if (spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0)
  fail("Docker is not running (start Docker Desktop or the Docker daemon).");

run("Install dependencies", ...viaPnpm(["install", "--frozen-lockfile"]));
run("Start Postgres (Docker Compose)", "docker", ["compose", "up", "-d", "--wait", "db"]);
run("Migrate and seed synthetic data", ...viaPnpm(["db:setup"]));
run("Production build", ...viaPnpm(["build"]));

console.log(
  `\n==> Serving http://localhost:${port} (replay mode, synthetic data). Ctrl+C to stop.`,
);
console.log("    Stop the database later with: docker compose down");
const server = spawn(
  pnpm[0],
  [...pnpm.slice(1), "--filter", "@churn/web", "start", "--port", port],
  {
    cwd: root,
    env,
    stdio: "inherit",
  },
);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => server.kill(sig));
server.on("exit", (code) => process.exit(code ?? 0));
