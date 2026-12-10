// sentry_get_issue: one Sentry issue with its latest event (stack trace, tags, release), bounded and PII-scrubbed.
// The same detail is the sentry://issues/{id} resource, returned as a resource_link.

import type { IssueDetail } from "@hub/core";
import * as z from "zod/v4";
import type { ToolContext } from "../context.js";
import { defineTool } from "../tool.js";
import type { Assert, Exact } from "./exact.js";

// id has no format check here, so the core answers a bad id with its fix-it hint.
const input = z.strictObject({ id: z.string() });

const frame = z.object({
  filename: z.string().nullable(),
  function: z.string().nullable(),
  module: z.string().nullable(),
  lineNo: z.number().nullable(),
  colNo: z.number().nullable(),
  inApp: z.boolean(),
  context: z.array(z.string()),
});

export const issueDetailOutput = z.object({
  id: z.string(),
  projectId: z.string(),
  level: z.string().nullable(),
  status: z.string().nullable(),
  firstSeen: z.string().nullable(),
  lastSeen: z.string().nullable(),
  count: z.number(),
  userCount: z.number(),
  eventId: z.string().nullable(),
  eventDate: z.string().nullable(),
  platform: z.string().nullable(),
  redactions: z.number(),
  resourceUri: z.string(),
  untrusted_content: z.object({
    title: z.string(),
    culprit: z.string().nullable(),
    shortId: z.string(),
    firstRelease: z.string().nullable(),
    release: z.string().nullable(),
    environment: z.string().nullable(),
    message: z.string().nullable(),
    exceptions: z.array(
      z.object({
        type: z.string().nullable(),
        value: z.string().nullable(),
        frames: z.array(frame),
        framesOmitted: z.number(),
      }),
    ),
    exceptionsOmitted: z.number(),
    tags: z.array(z.object({ key: z.string(), value: z.string() })),
    tagsOmitted: z.number(),
  }),
});
export type _IssueDetailOutputMatches = Assert<
  Exact<z.infer<typeof issueDetailOutput>, IssueDetail>
>;

/** The registered name of the issue resource, used as the link's name. */
export const ISSUE_RESOURCE = "sentry_issue";

export const getSentryIssueTool = defineTool<ToolContext, typeof input, typeof issueDetailOutput>({
  name: "sentry_get_issue",
  title: "Get a Sentry issue",
  description:
    "Returns one Sentry issue of a connected project with its latest event: the stack trace (last 5 exceptions, innermost 50 frames, code context for in-app frames), tags, release and environment. Emails, IP addresses, cookies, auth headers and secrets are removed, and request bodies, user data and breadcrumbs are never fetched. Event text is under untrusted_content. Get the issue id from sentry_list_issues. The same detail is the resource at resourceUri.",
  inputSchema: input,
  outputSchema: issueDetailOutput,
  annotations: { readOnlyHint: true, openWorldHint: true },
  // id is the id the core checked; level and status are short words it checked. No event text is quoted.
  summarize: (out) =>
    `Sentry issue ${out.id} (${out.level ?? "unknown level"}, ${out.status ?? "unknown status"}): ${out.count} events, ${out.userCount} users; ${
      out.eventId === null ? "no stored event" : "latest event read"
    }, ${out.redactions} values redacted.`,
  links: (out) => [
    {
      type: "resource_link",
      uri: out.resourceUri,
      name: ISSUE_RESOURCE,
      mimeType: "application/json",
    },
  ],
  run: async ({ id }, ctx, call) => ctx.sentry.getIssue({ id }, call),
});
