// The hub's resource set: every resource template the server registers for a caller.
// The registry sorts them by name and hides those of providers the caller's org has not connected.

import type { ToolContext } from "../context.js";
import type { HubResourceTemplate } from "../resource.js";
import { commitResource } from "./commit.js";
import { sentryIssueResource } from "./sentry.js";
import { vercelBuildLogResource, vercelDeploymentResource } from "./vercel.js";

export const hubResources: readonly HubResourceTemplate<ToolContext>[] = [
  commitResource,
  vercelDeploymentResource,
  vercelBuildLogResource,
  sentryIssueResource,
];
