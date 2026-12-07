// vercel_list_projects: the org's connected Vercel projects, one page at a time, read from the hub only.
// A thin wrapper over the core service; the summary counts projects and never quotes their names.

import type { ProjectList } from "@hub/core";
import * as z from "zod/v4";
import type { ToolContext } from "../context.js";
import { defineTool } from "../tool.js";
import type { Assert, Exact } from "./exact.js";
import { MORE_PAGES } from "./list-repos.js";

const input = z.strictObject({
  limit: z.number().int().min(1).max(50).optional(),
  cursor: z.string().min(1).max(200).optional(),
});
const output = z.object({
  items: z.array(z.object({ projectId: z.string(), name: z.string() })),
  nextCursor: z.string().nullable(),
});
export type _ListVercelProjectsOutputMatches = Assert<Exact<z.infer<typeof output>, ProjectList>>;

export const listVercelProjectsTool = defineTool<ToolContext, typeof input, typeof output>({
  name: "vercel_list_projects",
  title: "List connected Vercel projects",
  description:
    "Lists the Vercel projects connected to the hub for this org: project id (prj_...) and name. Call it first to find the project id to pass to vercel_list_deployments. It shows only connected projects, not every project on Vercel. Up to 50 per page; pass nextCursor back as cursor for the next page.",
  inputSchema: input,
  outputSchema: output,
  // Read from the hub's own allowlist: no Vercel call.
  annotations: { readOnlyHint: true, openWorldHint: false },
  // Project names come from Vercel, so the summary only counts them.
  summarize: (out) =>
    `Listed ${out.items.length} connected Vercel projects.${out.nextCursor === null ? "" : MORE_PAGES}`,
  run: async ({ limit, cursor }, ctx) =>
    ctx.vercel.listProjects({
      ...(limit === undefined ? {} : { limit }),
      ...(cursor === undefined ? {} : { cursor }),
    }),
});
