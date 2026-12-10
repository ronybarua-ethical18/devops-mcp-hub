// The one error the Vercel read and connect services throw: a short kind, a fixed message, and a fix-it hint.
// All text is written here; no token, Vercel reply, log line or caller input is ever copied into an error.

import { VercelError } from "@hub/integrations";
import { HubReadError } from "../read-error.js";

export type VercelReadErrorKind =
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

const MESSAGES: Record<VercelReadErrorKind, string> = {
  invalid_input: "Invalid input",
  not_connected: "Vercel is not connected",
  project_not_allowed: "Project is not connected to the hub",
  not_found: "Not found on Vercel",
  forbidden: "Vercel denied access",
  unauthorized: "Vercel rejected the hub's token",
  rate_limited: "Vercel rate limit reached",
  timeout: "Vercel did not answer in time",
  cancelled: "The call was cancelled",
  upstream: "Vercel returned an unexpected result",
};

export const HINTS = {
  project:
    "project must be a Vercel project id such as prj_abc123. Call vercel_list_projects to see the projects you can use.",
  deployment_id:
    "id must be a Vercel deployment id such as dpl_abc123. Call vercel_list_deployments to see the deployments you can use.",
  limit: "limit must be a whole number from 1 to 50.",
  cursor:
    "Pass nextCursor from the previous result unchanged, or leave cursor out to start from the first page.",
  environment: 'environment must be "production" or "preview", or left out.',
  state:
    "state must be one of BUILDING, ERROR, INITIALIZING, QUEUED, READY, CANCELED, or left out.",
  not_connected:
    "Vercel is not connected for this org. An admin can connect it in the hub dashboard.",
  project_not_allowed:
    "This project is not connected to the hub. Call vercel_list_projects to see the projects you can use.",
  not_found:
    "Vercel could not find it in a project connected to the hub. Call vercel_list_projects, then vercel_list_deployments, to see what you can use.",
  deployment_not_found:
    "No deployment with that id in a project connected to the hub. Call vercel_list_deployments to see the deployments you can use.",
  refused: "Vercel refused the hub's token. An admin must reconnect Vercel in the hub dashboard.",
  rate_limited: "Vercel's rate limit was reached. Try again after retryAfterSeconds.",
  rate_limited_unknown: "Vercel's rate limit was reached. Try again in a few minutes.",
  cancelled: "The call was cancelled before it finished. Call the tool again if you still need it.",
  flaky: "Vercel did not answer properly. Try again in a minute.",
  connect_projects: "projects must list 1 to 50 Vercel project ids or names.",
  connect_project_not_found:
    "A listed project was not found, or the token cannot see it. Check each project id or name and the team.",
} as const;

export class VercelReadError extends HubReadError {
  // `declare` narrows the type only: no field is redefined, so the base constructor's value stays.
  declare readonly kind: VercelReadErrorKind;

  constructor(kind: VercelReadErrorKind, hint: string, retryAfterSeconds?: number) {
    super(kind, MESSAGES[kind], hint, retryAfterSeconds);
    this.name = "VercelReadError";
  }
}

/** Turn an adapter error into a read error. Anything else is a bug and is rethrown as is. */
export function fromAdapterError(error: unknown, notFoundHint: string = HINTS.not_found): never {
  if (!(error instanceof VercelError)) throw error;
  switch (error.kind) {
    // Every id and cursor is checked before the call; one that still fails is not the model's to fix.
    case "invalid_input":
      throw new VercelReadError("invalid_input", HINTS.cursor);
    case "not_found":
      throw new VercelReadError("not_found", notFoundHint);
    case "forbidden":
    case "unauthorized":
      throw new VercelReadError(error.kind, HINTS.refused);
    case "rate_limited":
      // Point at retryAfterSeconds only when Vercel told us how long to wait.
      if (error.retryAfterSeconds === undefined) {
        throw new VercelReadError("rate_limited", HINTS.rate_limited_unknown);
      }
      throw new VercelReadError("rate_limited", HINTS.rate_limited, error.retryAfterSeconds);
    case "cancelled":
      throw new VercelReadError("cancelled", HINTS.cancelled);
    case "timeout":
    case "upstream":
      throw new VercelReadError(error.kind, HINTS.flaky);
  }
}
