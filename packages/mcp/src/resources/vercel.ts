// The vercel://deployments/{id} and vercel://deployments/{id}/build-log resources: one deployment, and its full redacted build log.
// Thin wrappers over the core service; the registry re-parses the output and maps every error to fixed text.

import type { DeploymentDetail, FullBuildLog } from "@hub/core";
import * as z from "zod/v4";
import type { ToolContext } from "../context.js";
import type { HubResourceTemplate } from "../resource.js";
import type { Assert, Exact } from "../tools/exact.js";
import { BUILD_LOG_RESOURCE } from "../tools/vercel-get-build-log.js";
import { deploymentEnvironment, deploymentState } from "../tools/vercel-list-deployments.js";

const deploymentOutput = z.object({
  id: z.string(),
  projectId: z.string(),
  state: deploymentState.nullable(),
  environment: deploymentEnvironment.nullable(),
  createdAt: z.string().nullable(),
  readyAt: z.string().nullable(),
  commitSha: z.string().nullable(),
  untrusted_content: z.object({
    url: z.string().nullable(),
    commitMessage: z.string().nullable(),
    commitRef: z.string().nullable(),
    creator: z.string().nullable(),
    errorMessage: z.string().nullable(),
  }),
});
export type _DeploymentOutputMatches = Assert<
  Exact<z.infer<typeof deploymentOutput>, DeploymentDetail>
>;

const fullLogOutput = z.object({
  deploymentId: z.string(),
  lineCount: z.number(),
  truncated: z.boolean(),
  redactions: z.number(),
  untrusted_content: z.object({ lines: z.array(z.string()) }),
});
export type _FullBuildLogOutputMatches = Assert<Exact<z.infer<typeof fullLogOutput>, FullBuildLog>>;

export const vercelDeploymentResource: HubResourceTemplate<ToolContext> = {
  name: "vercel_deployment",
  title: "Vercel deployment",
  description:
    "One deployment of a connected Vercel project, as JSON: state, environment, dates and commit SHA. URL, commit message, branch, creator and error message are under untrusted_content.",
  uriTemplate: "vercel://deployments/{id}",
  outputSchema: deploymentOutput,
  // A missing variable becomes "", which the core rejects with its fix-it hint like any bad input.
  read: async ({ id = "" }, ctx, call) => ctx.vercel.getDeployment({ id }, call),
};

export const vercelBuildLogResource: HubResourceTemplate<ToolContext> = {
  name: BUILD_LOG_RESOURCE,
  title: "Vercel build log",
  description:
    "The full build log of one deployment, as JSON: at most 5000 lines of 1000 characters, with secrets redacted and truncated set when Vercel had more. The lines are under untrusted_content.",
  uriTemplate: "vercel://deployments/{id}/build-log",
  outputSchema: fullLogOutput,
  read: async ({ id = "" }, ctx, call) => ctx.vercel.getFullBuildLog({ id }, call),
};
