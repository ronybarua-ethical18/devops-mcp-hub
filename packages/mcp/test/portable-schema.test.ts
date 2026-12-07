// Tests that tool JSON Schemas reach clients without type arrays (issue #36):
// the rewrite itself, the wrapped zod schema, and every tool the hub lists.

import { describe, expect, it } from "vitest";
import * as z from "zod/v4";
import { portableJsonSchema, withPortableJsonSchema } from "../src/portable-schema.js";
import { hubResources } from "../src/resources/commit.js";
import { hubTools } from "../src/tools/index.js";
import { fakeGithub, serveTools } from "./helpers/fake-github.js";

const DATA = ["enum", "const", "default", "examples"];
const MAPS = ["properties", "$defs", "definitions", "patternProperties", "dependentSchemas"];

/** Paths of every `type` keyword that is an array. Skips data values; walks every entry of a name-to-schema map, whatever its name. */
function typeArrays(node: unknown, path = "$"): string[] {
  if (Array.isArray(node)) return node.flatMap((item, i) => typeArrays(item, `${path}[${i}]`));
  if (typeof node !== "object" || node === null) return [];
  return Object.entries(node).flatMap(([key, value]) => {
    if (DATA.includes(key)) return [];
    if (MAPS.includes(key) && typeof value === "object" && value !== null) {
      return Object.entries(value).flatMap(([name, schema]) =>
        typeArrays(schema, `${path}.${key}.${name}`),
      );
    }
    const here = key === "type" && Array.isArray(value) ? [`${path}.type`] : [];
    return [...here, ...typeArrays(value, `${path}.${key}`)];
  });
}

describe("portableJsonSchema", () => {
  it("rewrites a type array as anyOf", () => {
    expect(portableJsonSchema({ type: ["string", "null"] })).toEqual({
      anyOf: [{ type: "string" }, { type: "null" }],
    });
  });

  it("spells a one-member type array as a plain type", () => {
    expect(portableJsonSchema({ type: ["string"] })).toEqual({ type: "string" });
  });

  it("rewrites type arrays nested in properties, items and anyOf", () => {
    const out = portableJsonSchema({
      type: "object",
      properties: {
        a: { type: ["number", "null"] },
        list: { type: "array", items: { type: ["string", "null"] } },
        either: { anyOf: [{ type: ["boolean", "null"] }, { type: "object" }] },
      },
    });
    expect(typeArrays(out)).toEqual([]);
    expect(out).toMatchObject({
      properties: {
        a: { anyOf: [{ type: "number" }, { type: "null" }] },
        list: { items: { anyOf: [{ type: "string" }, { type: "null" }] } },
      },
    });
  });

  it("keeps constraints next to the type array", () => {
    expect(portableJsonSchema({ type: ["string", "null"], description: "who" })).toEqual({
      description: "who",
      anyOf: [{ type: "string" }, { type: "null" }],
    });
  });

  it("keeps an existing anyOf by moving the new one into allOf", () => {
    const out = portableJsonSchema({ type: ["string", "null"], anyOf: [{ minLength: 1 }] });
    expect(out).toEqual({
      anyOf: [{ minLength: 1 }],
      allOf: [{ anyOf: [{ type: "string" }, { type: "null" }] }],
    });
  });

  it("leaves data in enum, const, default and examples alone", () => {
    const data = { type: ["a", "b"] };
    const schema = { enum: [data], const: data, default: data, examples: [data] };
    expect(portableJsonSchema(schema)).toEqual(schema);
  });

  it("rewrites fields named like a keyword: default, enum, const, examples", () => {
    const nullable = { type: ["string", "null"] };
    const out = portableJsonSchema({
      type: "object",
      properties: { default: nullable, enum: nullable, const: nullable, examples: nullable },
      $defs: { default: nullable },
      patternProperties: { "^x": nullable },
    });
    expect(typeArrays(out)).toEqual([]);
    expect(out).toMatchObject({
      properties: { default: { anyOf: [{ type: "string" }, { type: "null" }] } },
    });
  });

  it("does not change its argument", () => {
    const schema = { properties: { a: { type: ["string", "null"] } } };
    portableJsonSchema(schema);
    expect(schema).toEqual({ properties: { a: { type: ["string", "null"] } } });
  });
});

describe("withPortableJsonSchema", () => {
  const schema = z.object({ name: z.string().nullable() });
  const wrapped = withPortableJsonSchema(schema);

  it("serves JSON Schema without type arrays for input and output", () => {
    const options = { target: "draft-2020-12" } as const;
    for (const json of [
      wrapped["~standard"].jsonSchema.input(options),
      wrapped["~standard"].jsonSchema.output(options),
    ]) {
      expect(typeArrays(json)).toEqual([]);
      expect(json).toMatchObject({
        properties: { name: { anyOf: [{ type: "string" }, { type: "null" }] } },
      });
    }
  });

  it("validates with the zod schema", async () => {
    expect(await wrapped["~standard"].validate({ name: null })).toEqual({ value: { name: null } });
    const bad = await wrapped["~standard"].validate({ name: 1 });
    expect("issues" in bad && bad.issues?.length).toBeTruthy();
  });
});

describe("what clients see", () => {
  it("no listed tool has a type array in its input or output schema", async () => {
    const { client } = await serveTools([...hubTools], fakeGithub(), undefined, [...hubResources]);
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      expect(typeArrays(tool.inputSchema), tool.name).toEqual([]);
      expect(typeArrays(tool.outputSchema), tool.name).toEqual([]);
    }
  });
});
