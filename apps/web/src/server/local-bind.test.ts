import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const { scripts } = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../package.json", import.meta.url)), "utf8"),
) as { scripts: Record<string, string> };

describe("local bind", () => {
  it.each(["dev", "start"])("%s listens on 127.0.0.1 only", (name) => {
    expect(scripts[name]).toMatch(/--hostname 127\.0\.0\.1(\s|$)/);
  });
});
