// sentry_list_issues: one page of issues of a connected Sentry project, filtered by environment, release and first seen.
// A thin wrapper over the core service; titles, culprits and short ids stay under untrusted_content.

import type { IssueList } from "@hub/core";
import * as z from "zod/v4";
import type { ToolContext } from "../context.js";
import { defineTool } from "../tool.js";
import type { Assert, Exact } from "./exact.js";
import { MORE_PAGES } from "./list-repos.js";

// Strings have no format checks here, so the core answers a bad value with its fix-it hint.
const input = z.strictObject({
  project: z.string(),
  environment: z.string().optional(),
  release: z.string().optional(),
  firstSeenWithinHours: z.number().int().min(1).max(2160).optional(),
  limit: z.number().int().min(1).max(25).optional(),
  cursor: z.string().min(1).max(200).optional(),
});
const output = z.object({
  project: z.string(),
  items: z.array(
    z.object({
      id: z.string(),
      level: z.string().nullable(),
      status: z.string().nullable(),
      firstSeen: z.string().nullable(),
      lastSeen: z.string().nullable(),
      count: z.number(),
      userCount: z.number(),
    }),
  ),
  nextCursor: z.string().nullable(),
  redactions: z.number(),
  untrusted_content: z.object({
    issues: z.array(
      z.object({
        id: z.string(),
        shortId: z.string(),
        title: z.string(),
        culprit: z.string().nullable(),
      }),
    ),
  }),
});
export type _ListSentryIssuesOutputMatches = Assert<Exact<z.infer<typeof output>, IssueList>>;

export const listSentryIssuesTool = defineTool<ToolContext, typeof input, typeof output>({
  name: "sentry_list_issues",
  title: "List Sentry issues",
  description:
    "Lists issues of one connected Sentry project (slug or numeric id from sentry_list_projects), at most 25 per page. Optional filters: environment; release, which returns the issues first seen in that release (the release is usually the git commit SHA of a deployment); firstSeenWithinHours, issues first seen in the last N hours. Titles and culprits are under untrusted_content, with personal data removed. Pass nextCursor back as cursor for the next page.",
  inputSchema: input,
  outputSchema: output,
  annotations: { readOnlyHint: true, openWorldHint: true },
  // project is the hub-stored slug; no issue text is ever quoted.
  summarize: (out) =>
    `Listed ${out.items.length} issues in Sentry project ${out.project}.${out.nextCursor === null ? "" : MORE_PAGES}`,
  run: async (i, ctx, call) =>
    ctx.sentry.listIssues(
      {
        project: i.project,
        ...(i.environment === undefined ? {} : { environment: i.environment }),
        ...(i.release === undefined ? {} : { release: i.release }),
        ...(i.firstSeenWithinHours === undefined
          ? {}
          : { firstSeenWithinHours: i.firstSeenWithinHours }),
        ...(i.limit === undefined ? {} : { limit: i.limit }),
        ...(i.cursor === undefined ? {} : { cursor: i.cursor }),
      },
      call,
    ),
});
