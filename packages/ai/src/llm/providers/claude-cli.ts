import { type ChildProcess, spawn as nodeSpawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { assertLiveAllowed } from "../ci-guard.js";
import { LlmError } from "../errors.js";
import type { LlmProvider, LlmRequest, LlmResponse, ModelTier } from "../types.js";

/** Env vars removed from the child so a call always bills the subscription (ADR-016). */
export const STRIPPED_ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_API_KEY_DEMO",
] as const;

export const DEFAULT_CLI_TIMEOUT_MS = 60_000;

export interface ClaudeArgsInput {
  /** Model alias (haiku, sonnet) or a full model id. */
  model: string;
  /** Path of the file holding the replaced system prompt. */
  systemPromptFile: string;
}

/**
 * Pure argv builder for ADR-016, verified against a real call on 2026-11-29: print mode, JSON
 * output, no built-in tools, no MCP, replaced system prompt, one turn, nothing written to disk.
 * The prompt is never in argv; it goes to stdin. The CLI has no max-output-tokens flag, so
 * `LlmRequest.maxOutputTokens` is not enforced for claude-cli; the output byte cap bounds it.
 */
export function buildClaudeArgs(input: ClaudeArgsInput): string[] {
  return [
    "-p",
    "--model",
    input.model,
    "--output-format",
    "json",
    "--tools",
    "",
    "--strict-mcp-config",
    "--disallowedTools",
    "mcp__*",
    "--system-prompt-file",
    input.systemPromptFile,
    "--max-turns",
    "1",
    "--no-session-persistence",
    "--disable-slash-commands",
  ];
}

/** Variables the CLI needs to find its binary and its subscription login. Nothing else passes. */
export const CHILD_ENV_ALLOWLIST = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LC_ALL",
  "TMPDIR",
  "TERM",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "CLAUDE_CONFIG_DIR",
] as const;

/** Never forwarded even if a caller lists them (defense in depth). */
const DENIED_ENV = /^(DATABASE_URL|ANTHROPIC_|AWS_|CLAUDE_CODE_)/;

/**
 * Child environment: only allowlisted keys from `source`, minus credential and session variables.
 * The caller passes `source` (the package never reads process.env).
 */
export function buildChildEnv(
  source: Record<string, string | undefined>,
  allowlist: readonly string[] = CHILD_ENV_ALLOWLIST,
): Record<string, string | undefined> {
  const stripped: readonly string[] = STRIPPED_ENV_KEYS;
  return Object.fromEntries(
    Object.entries(source).filter(
      ([key, value]) =>
        value !== undefined &&
        allowlist.includes(key) &&
        !stripped.includes(key) &&
        !DENIED_ENV.test(key),
    ),
  );
}

const cliResultSchema = z.object({
  is_error: z.boolean().optional(),
  result: z.string(),
  usage: z
    .object({
      input_tokens: z.number().default(0),
      output_tokens: z.number().default(0),
      cache_read_input_tokens: z.number().nullish(),
      cache_creation_input_tokens: z.number().nullish(),
    })
    .default({ input_tokens: 0, output_tokens: 0 }),
  modelUsage: z.record(z.string(), z.unknown()).optional(),
});

export type SpawnLike = (
  command: string,
  args: readonly string[],
  options: {
    cwd: string;
    env: Record<string, string | undefined>;
    shell: false;
    detached: true;
  },
) => ChildProcess;

/** Cap on captured stdout and on stderr, each. */
export const MAX_CLI_OUTPUT_BYTES = 2 * 1024 * 1024;

export interface ClaudeCliConfig {
  binary?: string;
  timeoutMs?: number;
  models?: Partial<Record<ModelTier, string>>;
  /** Child environment, already filtered by the caller (see `buildChildEnv`). Default: empty. */
  env?: Record<string, string | undefined>;
  spawn?: SpawnLike;
  /** Overrides the CI env var check. */
  ci?: boolean;
  /** Test hook: where the neutral working directory is created. */
  tmpRoot?: string;
  /** Test hook for the output cap. */
  maxOutputBytes?: number;
}

const DEFAULT_MODELS: Record<ModelTier, string> = { fast: "haiku", smart: "sonnet" };

function renderPrompt(req: LlmRequest): string {
  const only = req.messages[0];
  if (req.messages.length === 1 && only?.role === "user") return only.content;
  // Random delimiter per call: untrusted text cannot close a block and forge another turn.
  const nonce = globalThis.crypto.randomUUID();
  const blocks = req.messages.map(
    (m) => `<turn-${nonce} role="${m.role}">\n${m.content}\n</turn-${nonce}>`,
  );
  return `The conversation follows as turn blocks delimited by turn-${nonce}. Reply as the assistant to the last user turn.\n\n${blocks.join("\n")}`;
}

function toSpawnError(err: unknown, binary: string): LlmError {
  const code = (err as { code?: string } | null)?.code;
  if (code === "ENOENT") {
    return new LlmError("cli_missing", `claude CLI not found (looked for "${binary}").`, {
      cause: err,
    });
  }
  return new LlmError("cli_exit", "claude CLI could not be started.", { cause: err });
}

interface RunResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

function run(
  spawnFn: SpawnLike,
  binary: string,
  args: string[],
  opts: { cwd: string; env: Record<string, string | undefined> },
  stdin: string,
  timeoutMs: number,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawnFn(binary, args, { ...opts, shell: false, detached: true });
    } catch (err) {
      reject(toSpawnError(err, binary));
      return;
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    /** Kills the whole process group (the child is a group leader), falling back to the child. */
    const killTree = () => {
      try {
        if (child.pid === undefined) throw new Error("no pid");
        process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const onAbort = () => {
      killTree();
      finish(() => reject(new LlmError("cli_exit", "claude CLI call was aborted.")));
    };
    function finish(fn: () => void) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn();
    }
    const timer = setTimeout(() => {
      killTree();
      finish(() =>
        reject(new LlmError("cli_timeout", `claude CLI did not finish within ${timeoutMs} ms.`)),
      );
    }, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    const overflow = () => {
      killTree();
      finish(() =>
        reject(new LlmError("invalid_output", `claude CLI output exceeded ${maxBytes} bytes.`)),
      );
    };
    child.stdout?.on("data", (d: string) => {
      stdout += d;
      if (stdout.length > maxBytes) overflow();
    });
    child.stderr?.on("data", (d: string) => {
      stderr += d;
      if (stderr.length > maxBytes) overflow();
    });
    child.on("error", (err) => finish(() => reject(toSpawnError(err, binary))));
    child.on("close", (code) => finish(() => resolve({ stdout, stderr, code })));
    child.stdin?.on("error", () => undefined); // EPIPE when the child exits early; close reports it
    child.stdin?.end(stdin);
  });
}

export interface ClaudeCliProvider extends LlmProvider {
  readonly name: "claude-cli";
}

/** Live provider over the headless `claude` CLI (subscription, ADR-005 and ADR-016). */
export function createClaudeCliProvider(config: ClaudeCliConfig = {}): ClaudeCliProvider {
  const binary = config.binary ?? "claude";
  const timeoutMs = config.timeoutMs ?? DEFAULT_CLI_TIMEOUT_MS;
  const spawnFn: SpawnLike = config.spawn ?? (nodeSpawn as unknown as SpawnLike);
  const models = { ...DEFAULT_MODELS, ...config.models };

  return {
    name: "claude-cli",
    async complete(req, signal) {
      assertLiveAllowed("claude-cli", config.ci);
      const started = Date.now();
      const model = models[req.tier];
      const env = buildChildEnv(config.env ?? {}, Object.keys(config.env ?? {}));
      const cwd = await mkdtemp(join(config.tmpRoot ?? tmpdir(), "churn-claude-"));
      try {
        const systemPromptFile = join(cwd, "system.txt");
        await writeFile(systemPromptFile, req.system, "utf8");
        const { stdout, stderr, code } = await run(
          spawnFn,
          binary,
          buildClaudeArgs({ model, systemPromptFile }),
          { cwd, env },
          renderPrompt(req),
          timeoutMs,
          config.maxOutputBytes ?? MAX_CLI_OUTPUT_BYTES,
          signal,
        );
        if (code !== 0) {
          // stderr can echo prompt fragments; keep only its first line.
          const firstLine = stderr.trim().split("\n")[0]?.slice(0, 200) ?? "";
          throw new LlmError(
            "cli_exit",
            `claude CLI exited with code ${code}. ${firstLine}`.trim(),
          );
        }
        let parsed: z.infer<typeof cliResultSchema>;
        try {
          parsed = cliResultSchema.parse(JSON.parse(stdout));
        } catch (err) {
          throw new LlmError("invalid_output", "claude CLI output was not the expected JSON.", {
            cause: err,
          });
        }
        if (parsed.is_error) {
          throw new LlmError("cli_exit", "claude CLI reported an error result.");
        }
        const usage = parsed.usage;
        const response: LlmResponse = {
          text: parsed.result,
          usage: {
            // Cache creation tokens are billed as input, so they count toward inputTokens.
            inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0),
            outputTokens: usage.output_tokens,
            cacheReadTokens: usage.cache_read_input_tokens ?? 0,
          },
          model: Object.keys(parsed.modelUsage ?? {})[0] ?? model,
          provider: "claude-cli",
          latencyMs: Date.now() - started,
        };
        return response;
      } finally {
        await rm(cwd, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };
}
