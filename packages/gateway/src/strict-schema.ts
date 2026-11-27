import { z } from "zod";

type JsonSchema = Record<string, unknown>;

/**
 * Convert a Zod schema to the JSON Schema form OpenAI structured outputs accept in strict mode:
 * every object closed (additionalProperties: false) and every property listed as required.
 * Optional fields must be modelled as nullable in the Zod schema.
 */
export function toStrictJsonSchema(schema: z.ZodType): JsonSchema {
  const raw = z.toJSONSchema(schema, {
    target: "draft-7",
    io: "output",
    unrepresentable: "throw",
  }) as JsonSchema;
  delete raw.$schema;
  return tighten(raw);
}

function tighten(node: unknown): JsonSchema {
  if (Array.isArray(node)) return node.map(tighten) as unknown as JsonSchema;
  if (node === null || typeof node !== "object") return node as JsonSchema;
  const out: JsonSchema = {};
  for (const [k, v] of Object.entries(node))
    out[k] = typeof v === "object" && v !== null ? tighten(v) : v;
  if (out.type === "object" && typeof out.properties === "object" && out.properties !== null) {
    out.additionalProperties = false;
    out.required = Object.keys(out.properties);
  }
  return out;
}
