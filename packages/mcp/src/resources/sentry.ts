// The sentry://issues/{id} resource: one Sentry issue with its bounded, PII-scrubbed latest event.
// A thin wrapper over the core service; the registry re-parses the output and maps every error to fixed text.

import type { ToolContext } from "../context.js";
import type { HubResourceTemplate } from "../resource.js";
import { ISSUE_RESOURCE, issueDetailOutput } from "../tools/sentry-get-issue.js";

export const sentryIssueResource: HubResourceTemplate<ToolContext> = {
  name: ISSUE_RESOURCE,
  title: "Sentry issue",
  description:
    "One issue of a connected Sentry project with its latest event, as JSON: the same detail sentry_get_issue returns. Event text is under untrusted_content, with personal data and secrets removed.",
  uriTemplate: "sentry://issues/{id}",
  outputSchema: issueDetailOutput,
  // A missing variable becomes "", which the core rejects with its fix-it hint like any bad input.
  read: async ({ id = "" }, ctx, call) => ctx.sentry.getIssue({ id }, call),
};
