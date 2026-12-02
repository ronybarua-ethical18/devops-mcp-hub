// Locks down what a client sees from the hub: the tool list and the resource templates, exactly as the SDK client gets them.
// If this fails, a change reached connected clients: say what changed and why in the PR, then update with `pnpm --filter @hub/mcp exec vitest run -u`.

import { describe, expect, it } from "vitest";
import { hubResources } from "../src/resources/commit.js";
import { hubTools } from "../src/tools/index.js";
import { fakeGithub, serveTools } from "./helpers/fake-github.js";

describe("what clients see", () => {
  it("tools/list and resources/templates/list match the committed snapshot", async () => {
    const { client } = await serveTools([...hubTools], fakeGithub(), undefined, [...hubResources]);
    const { tools } = await client.listTools();
    const { resourceTemplates } = await client.listResourceTemplates();
    const seen = `${JSON.stringify({ tools, resourceTemplates }, null, 2)}\n`;
    await expect(seen).toMatchFileSnapshot("./__snapshots__/tools-list.json");
  });
});
