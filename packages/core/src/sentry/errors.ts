// The one error the Sentry read and connect services throw: a short kind, a fixed message, and a fix-it hint.
// All text is written here; no token, Sentry reply, event text or caller input is ever copied into an error.

import { SentryError } from "@hub/integrations";
import { HubReadError } from "../read-error.js";

export type SentryReadErrorKind =
  | "invalid_input"
  | "not_connected"
  | "project_not_allowed"
  | "not_found"
  | "forbidden"
  | "unauthorized"
  | "rate_limited"
  | "timeout"
  | "cancelled"
  | "upstream";

const MESSAGES: Record<SentryReadErrorKind, string> = {
  invalid_input: "Invalid input",
  not_connected: "Sentry is not connected",
  project_not_allowed: "Project is not connected to the hub",
  not_found: "Not found on Sentry",
  forbidden: "Sentry denied access",
  unauthorized: "Sentry rejected the hub's token",
  rate_limited: "Sentry rate limit reached",
  timeout: "Sentry did not answer in time",
  cancelled: "The call was cancelled",
  upstream: "Sentry returned an unexpected result",
};

export const HINTS = {
  project:
    "project must be a connected Sentry project slug such as web, or its numeric id. Call sentry_list_projects to see the projects you can use.",
  project_ambiguous:
    "Two connected Sentry projects share this slug. Pass the numeric project id from sentry_list_projects instead.",
  issue_id:
    "id must be a numeric Sentry issue id such as 1234567. Call sentry_list_issues to see the issues you can use.",
  limit: "limit must be a whole number from 1 to 25.",
  cursor:
    "Pass nextCursor from the previous result unchanged, or leave cursor out to start from the first page.",
  environment:
    "environment must be a Sentry environment name such as production: no spaces, quotes or slashes.",
  release:
    "release must be a Sentry release name, usually the git commit SHA: no spaces, quotes or slashes, at most 200 characters.",
  hours: "firstSeenWithinHours must be a whole number from 1 to 2160 (90 days).",
  not_connected:
    "Sentry is not connected for this org. An admin can connect it in the hub dashboard.",
  project_not_allowed:
    "This project is not connected to the hub. Call sentry_list_projects to see the projects you can use.",
  project_unavailable:
    "Sentry no longer finds this project, or the hub's token can no longer see it. Call sentry_list_projects; an admin may need to reconnect Sentry.",
  issue_not_found:
    "No issue with that id in a project connected to the hub. Call sentry_list_issues to see the issues you can use.",
  refused: "Sentry refused the hub's token. An admin must reconnect Sentry in the hub dashboard.",
  rate_limited: "Sentry's rate limit was reached. Try again after retryAfterSeconds.",
  rate_limited_unknown: "Sentry's rate limit was reached. Try again in a few minutes.",
  cancelled: "The call was cancelled before it finished. Call the tool again if you still need it.",
  flaky: "Sentry did not answer properly. Try again in a minute.",
  paging_unknown:
    "Sentry answered with a next page in a format the hub does not read, so the list can't be paged. Retrying won't help: narrow the filters (release, environment, firstSeenWithinHours) so the issues fit on one page.",
  connect_org: 'organization must be a Sentry organization slug, and region "us" or "de".',
  connect_projects: "projects must list 1 to 50 Sentry project slugs.",
  connect_project_not_found:
    "A listed project was not found, or the token cannot see it. Check each project slug, the organization and the region.",
} as const;

export class SentryReadError extends HubReadError {
  // `declare` narrows the type only: no field is redefined, so the base constructor's value stays.
  declare readonly kind: SentryReadErrorKind;

  constructor(kind: SentryReadErrorKind, hint: string, retryAfterSeconds?: number) {
    super(kind, MESSAGES[kind], hint, retryAfterSeconds);
    this.name = "SentryReadError";
  }
}

/** Turn an adapter error into a read error. Anything else is a bug and is rethrown as is. */
export function fromAdapterError(
  error: unknown,
  notFoundHint: string = HINTS.issue_not_found,
): never {
  if (!(error instanceof SentryError)) throw error;
  switch (error.kind) {
    // Every id, filter and cursor is checked before the call; one that still fails is not the model's to fix.
    case "invalid_input":
      throw new SentryReadError("invalid_input", HINTS.cursor);
    case "not_found":
      throw new SentryReadError("not_found", notFoundHint);
    case "forbidden":
    case "unauthorized":
      throw new SentryReadError(error.kind, HINTS.refused);
    case "rate_limited":
      if (error.retryAfterSeconds === undefined) {
        throw new SentryReadError("rate_limited", HINTS.rate_limited_unknown);
      }
      throw new SentryReadError("rate_limited", HINTS.rate_limited, error.retryAfterSeconds);
    case "cancelled":
      throw new SentryReadError("cancelled", HINTS.cancelled);
    case "timeout":
    case "upstream":
      if (error.reason === "unknown_cursor") {
        throw new SentryReadError("upstream", HINTS.paging_unknown);
      }
      throw new SentryReadError(error.kind, HINTS.flaky);
  }
}
