import { TOOL_DESCRIPTIONS, TOOL_NAMES, ToolInputs, type ToolName } from "@churn/shared/tools";
import { z } from "zod";

export interface ToolCatalogEntry {
  name: ToolName;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** Names, descriptions and JSON Schemas of the tools' inputs, rendered from the Zod schemas. */
export function toolCatalog(): ToolCatalogEntry[] {
  return TOOL_NAMES.map((name) => ({
    name,
    description: TOOL_DESCRIPTIONS[name],
    inputSchema: z.toJSONSchema(ToolInputs[name], { io: "input" }) as Record<string, unknown>,
  }));
}

/** The catalog as prompt text, one block per tool. */
export function renderToolCatalog(): string {
  return toolCatalog()
    .map(
      (t) => `### ${t.name}\n${t.description}\nInput JSON Schema: ${JSON.stringify(t.inputSchema)}`,
    )
    .join("\n\n");
}
