// vercel_get_build_log: a bounded, redacted excerpt of one deployment's build log (the tail and the first error window).
// The full redacted log is the vercel://deployments/{id}/build-log resource, returned as a resource_link.

import type { BuildLogExcerpt } from "@hub/core";
import * as z from "zod/v4";
import type { ToolContext } from "../context.js";
import { defineTool } from "../tool.js";
import type { Assert, Exact } from "./exact.js";
import { deploymentState } from "./vercel-list-deployments.js";

// id has no length bounds, so the core answers an empty, long or bad id with its fix-it hint.
const input = z.strictObject({ id: z.string() });
const output = z.object({
  deploymentId: z.string(),
  state: deploymentState.nullable(),
  totalLines: z.number(),
  truncated: z.boolean(),
  errorWindowStart: z.number().nullable(),
  redactions: z.number(),
  fullLogUri: z.string(),
  untrusted_content: z.object({
    errorWindow: z.array(z.string()),
    tail: z.array(z.string()),
  }),
});
export type _BuildLogOutputMatches = Assert<Exact<z.infer<typeof output>, BuildLogExcerpt>>;

/** The registered name of the full build-log resource, used as the link's name. */
export const BUILD_LOG_RESOURCE = "vercel_build_log";

export const getBuildLogTool = defineTool<ToolContext, typeof input, typeof output>({
  name: "vercel_get_build_log",
  title: "Get a Vercel build log",
  description:
    "Returns the end of one deployment's build log (the last 200 lines) and the lines around the first error, with secrets redacted. Log lines are under untrusted_content. Get the deployment id from vercel_list_deployments. The full redacted log is the resource at fullLogUri.",
  inputSchema: input,
  outputSchema: output,
  annotations: { readOnlyHint: true, openWorldHint: true },
  // deploymentId is the id the core checked; state is a known enum value. No log line is ever quoted.
  summarize: (out) => {
    const window = out.errorWindowStart === null ? "no separate error window" : "an error window";
    const truncated = out.truncated ? " (log truncated)" : "";
    return `Build log of ${out.deploymentId} (${out.state ?? "unknown state"}): ${out.totalLines} lines read${truncated}, ${window}, ${out.redactions} secrets redacted.`;
  },
  links: (out) => [
    {
      type: "resource_link",
      uri: out.fullLogUri,
      name: BUILD_LOG_RESOURCE,
      mimeType: "application/json",
    },
  ],
  run: async ({ id }, ctx, call) => ctx.vercel.getBuildLog({ id }, call),
});
