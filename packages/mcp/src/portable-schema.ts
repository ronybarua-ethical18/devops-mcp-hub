// Rewrites tool JSON Schemas so clients with a single-`type` dialect accept them: `type: ["string", "null"]` becomes anyOf.
// Zod 4 always folds a nullable primitive into a type array; the registry wraps each schema with this before the SDK lists it.

import type { StandardSchemaWithJSON } from "@modelcontextprotocol/server";

/** Keywords whose values are data, not schemas: a `type` array inside them must stay as written. */
const DATA_KEYWORDS = new Set(["enum", "const", "default", "examples"]);
/** Keywords that map names to schemas: every entry is a schema, even one named `default` or `enum`. */
const SCHEMA_MAPS = new Set([
  "properties",
  "$defs",
  "definitions",
  "patternProperties",
  "dependentSchemas",
]);

/**
 * A copy of a JSON Schema with every `type` array spelled as `anyOf: [{ type }, ...]`; a one-member array becomes a plain type.
 * Same meaning in every draft. Other keywords stay beside the anyOf; an anyOf already there is kept, and the new one goes into allOf.
 */
export function portableJsonSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(portableJsonSchema);
  if (typeof node !== "object" || node === null) return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (DATA_KEYWORDS.has(key)) out[key] = value;
    else if (SCHEMA_MAPS.has(key) && isPlainObject(value)) out[key] = mapValues(value);
    else out[key] = portableJsonSchema(value);
  }
  const type = out.type;
  if (!Array.isArray(type)) return out;
  delete out.type;
  if (type.length === 1) return { ...out, type: type[0] };
  const anyOf = type.map((member: unknown) => ({ type: member }));
  if (out.anyOf === undefined) return { ...out, anyOf };
  const allOf = Array.isArray(out.allOf) ? out.allOf : [];
  return { ...out, allOf: [...allOf, { anyOf }] };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Each entry of a name-to-schema map, rewritten as a schema. */
function mapValues(map: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(map).map(([name, schema]) => [name, portableJsonSchema(schema)]),
  );
}

/** The same schema for validation, with portable JSON Schema for tools/list. The zod schema itself is unchanged. */
export function withPortableJsonSchema<S extends StandardSchemaWithJSON>(
  schema: S,
): StandardSchemaWithJSON<
  StandardSchemaWithJSON.InferInput<S>,
  StandardSchemaWithJSON.InferOutput<S>
> {
  const standard = schema["~standard"];
  return {
    "~standard": {
      ...standard,
      jsonSchema: {
        input: (options) =>
          portableJsonSchema(standard.jsonSchema.input(options)) as Record<string, unknown>,
        output: (options) =>
          portableJsonSchema(standard.jsonSchema.output(options)) as Record<string, unknown>,
      },
    },
  };
}
