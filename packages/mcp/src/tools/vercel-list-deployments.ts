// vercel_list_deployments: one page of deployments of a connected Vercel project, newest first.
// A thin wrapper over the core service; URLs, commit messages, branches and creators stay under untrusted_content.

import type { DeploymentList } from "@hub/core";
import * as z from "zod/v4";
import type { ToolContext } from "../context.js";
import { defineTool } from "../tool.js";
import type { Assert, Exact } from "./exact.js";
import { MORE_PAGES } from "./list-repos.js";

export const DEPLOYMENT_STATES = [
  "BUILDING",
  "ERROR",
  "INITIALIZING",
  "QUEUED",
  "READY",
  "CANCELED",
] as const;
export const deploymentState = z.enum(DEPLOYMENT_STATES);
export const deploymentEnvironment = z.enum(["production", "preview"]);

// project has no length bounds, so the core answers an empty, long or bad id with its fix-it hint.
const input = z.strictObject({
  project: z.string(),
  environment: deploymentEnvironment.optional(),
  state: deploymentState.optional(),
  limit: z.number().int().min(1).max(50).optional(),
  cursor: z.string().min(1).max(200).optional(),
});
const output = z.object({
  project: z.string(),
  items: z.array(
    z.object({
      id: z.string(),
      state: deploymentState.nullable(),
      environment: deploymentEnvironment.nullable(),
      createdAt: z.string().nullable(),
      readyAt: z.string().nullable(),
      commitSha: z.string().nullable(),
    }),
  ),
  nextCursor: z.string().nullable(),
  untrusted_content: z.object({
    deployments: z.array(
      z.object({
        id: z.string(),
        url: z.string().nullable(),
        commitMessage: z.string().nullable(),
        commitRef: z.string().nullable(),
        creator: z.string().nullable(),
      }),
    ),
  }),
});
export type _ListDeploymentsOutputMatches = Assert<Exact<z.infer<typeof output>, DeploymentList>>;

export const listDeploymentsTool = defineTool<ToolContext, typeof input, typeof output>({
  name: "vercel_list_deployments",
  title: "List Vercel deployments",
  description:
    "Lists deployments of one connected Vercel project, newest first: id, state, environment, dates and commit SHA. URLs, commit messages, branches and creators are under untrusted_content. Get the project id from vercel_list_projects. To see why a build failed, pass a deployment id to vercel_get_build_log. Filter by environment or state; up to 50 per page; pass nextCursor back as cursor for the next page.",
  inputSchema: input,
  outputSchema: output,
  annotations: { readOnlyHint: true, openWorldHint: true },
  // out.project is the stored project id the core checked against the allowlist.
  summarize: (out) =>
    `Listed ${out.items.length} deployments in project ${out.project}.${out.nextCursor === null ? "" : MORE_PAGES}`,
  run: async ({ project, environment, state, limit, cursor }, ctx, call) =>
    ctx.vercel.listDeployments(
      {
        project,
        ...(environment === undefined ? {} : { environment }),
        ...(state === undefined ? {} : { state }),
        ...(limit === undefined ? {} : { limit }),
        ...(cursor === undefined ? {} : { cursor }),
      },
      call,
    ),
});
