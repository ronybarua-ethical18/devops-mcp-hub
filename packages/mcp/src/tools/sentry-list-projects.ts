// sentry_list_projects: the org's connected Sentry projects, one page at a time, read from the hub only.
// A thin wrapper over the core service; the summary counts projects and never quotes their slugs.

import type { SentryProjectList } from "@hub/core";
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
  items: z.array(z.object({ projectId: z.string(), slug: z.string() })),
  nextCursor: z.string().nullable(),
});
export type _ListSentryProjectsOutputMatches = Assert<
  Exact<z.infer<typeof output>, SentryProjectList>
>;

export const listSentryProjectsTool = defineTool<ToolContext, typeof input, typeof output>({
  name: "sentry_list_projects",
  title: "List connected Sentry projects",
  description:
    "Lists the Sentry projects connected to the hub for this org: numeric project id and slug. Call it first to find the project to pass to sentry_list_issues. It shows only connected projects, not every project on Sentry. Up to 50 per page; pass nextCursor back as cursor for the next page.",
  inputSchema: input,
  outputSchema: output,
  // Read from the hub's own allowlist: no Sentry call.
  annotations: { readOnlyHint: true, openWorldHint: false },
  summarize: (out) =>
    `Listed ${out.items.length} connected Sentry projects.${out.nextCursor === null ? "" : MORE_PAGES}`,
  run: async ({ limit, cursor }, ctx) =>
    ctx.sentry.listProjects({
      ...(limit === undefined ? {} : { limit }),
      ...(cursor === undefined ? {} : { cursor }),
    }),
});
