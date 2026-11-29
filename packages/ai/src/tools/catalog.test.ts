import { TOOL_NAMES } from "@churn/shared/tools";
import { describe, expect, it } from "vitest";
import { renderToolCatalog, toolCatalog } from "./catalog.js";

describe("toolCatalog", () => {
  it("lists every tool with a description and an object JSON Schema", () => {
    const catalog = toolCatalog();
    expect(catalog.map((t) => t.name)).toEqual([...TOOL_NAMES]);
    for (const t of catalog) {
      expect(t.description.length).toBeGreaterThan(0);
      expect(t.inputSchema.type).toBe("object");
    }
  });

  it("renders one block per tool for prompts", () => {
    const text = renderToolCatalog();
    for (const name of TOOL_NAMES) expect(text).toContain(`### ${name}`);
  });
});
