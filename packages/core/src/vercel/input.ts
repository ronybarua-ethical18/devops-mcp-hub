// Checks and shapes what callers send to the Vercel read service: ids, page sizes, filters and cursors.
// Bad input fails here with a fix-it hint, before any database lookup, token reveal or Vercel call.

import { HINTS, VercelReadError } from "./errors.js";

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;

export type DeploymentState =
  "BUILDING" | "ERROR" | "INITIALIZING" | "QUEUED" | "READY" | "CANCELED";

const STATES: ReadonlySet<string> = new Set<DeploymentState>([
  "BUILDING",
  "ERROR",
  "INITIALIZING",
  "QUEUED",
  "READY",
  "CANCELED",
]);
const ENVIRONMENTS: ReadonlySet<string> = new Set(["production", "preview"]);

// The same rules the Vercel adapter applies, so an id that passes here can't change a URL path there.
const PROJECT_ID = /^prj_[A-Za-z0-9]{1,64}$/;
// Never only dots: "." and ".." would be collapsed by URL resolution and change the path.
const PROJECT_NAME = /^(?!\.{1,2}$)[a-z0-9._-]{1,100}$/;
const DEPLOYMENT_ID = /^dpl_[A-Za-z0-9]{1,64}$/;
const COMMIT_SHA = /^[0-9a-f]{7,40}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isProjectId(value: string): boolean {
  return PROJECT_ID.test(value);
}

/** A Vercel project name as Vercel allows it; anything else is not stored as a trusted name. */
export function isProjectName(value: string): boolean {
  return PROJECT_NAME.test(value);
}

export function checkProjectId(value: string): string {
  if (!PROJECT_ID.test(value)) throw new VercelReadError("invalid_input", HINTS.project);
  return value;
}

export function checkDeploymentId(value: string): string {
  if (!DEPLOYMENT_ID.test(value)) throw new VercelReadError("invalid_input", HINTS.deployment_id);
  return value;
}

export function checkState(value: string | undefined): DeploymentState | undefined {
  if (value === undefined) return undefined;
  if (!STATES.has(value)) throw new VercelReadError("invalid_input", HINTS.state);
  return value as DeploymentState;
}

export function checkEnvironment(value: string | undefined): "production" | "preview" | undefined {
  if (value === undefined) return undefined;
  if (!ENVIRONMENTS.has(value)) throw new VercelReadError("invalid_input", HINTS.environment);
  return value as "production" | "preview";
}

export function isDeploymentId(value: string): boolean {
  return DEPLOYMENT_ID.test(value);
}

// One DNS label under vercel.app, lower case only: the form of the hostnames Vercel generates for deployments.
const VERCEL_HOSTNAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/;

/**
 * True for a generated deployment hostname ("<project>-<hash>-<scope>.vercel.app"). Its hash part looks random to
 * the entropy pass, which would redact the whole label; a lower-case DNS label is not a secret format, so it is kept.
 */
export function isVercelHostname(value: string): boolean {
  return VERCEL_HOSTNAME.test(value);
}

/** A known deployment state, or null: anything else from Vercel is not put in trusted output. */
export function stateOrNull(value: string | null): DeploymentState | null {
  return value !== null && STATES.has(value) ? (value as DeploymentState) : null;
}

/** "production" or "preview", or null for anything else (custom environments included). */
export function environmentOrNull(value: string | null): "production" | "preview" | null {
  return value !== null && ENVIRONMENTS.has(value) ? (value as "production" | "preview") : null;
}

/** A commit SHA, or null: meta fields can be set by whoever made the deployment, so check the form. */
export function shaOrNull(value: string | null): string | null {
  return value !== null && COMMIT_SHA.test(value) ? value : null;
}

/** A page size of 1 to 50, default 20. Anything else is invalid_input, never silently clamped. */
export function checkLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new VercelReadError("invalid_input", HINTS.limit);
  }
  return limit;
}

/**
 * Cut `text` to `max` characters and say how much was cut. `originalLength` is the length before
 * an earlier cut (the adapter's per-line cap), so the count is from what the provider sent.
 */
export function capText(text: string, max: number, originalLength = text.length): string {
  const total = Math.max(originalLength, text.length);
  if (total <= max) return text;
  return `${text.slice(0, max)}[truncated: ${total - max} more characters]`;
}

function decode(cursor: string): unknown {
  try {
    return JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

/** Deployment-list cursor: base64url of {"until": <ms>}. */
export function encodeUntil(until: number): string {
  return Buffer.from(JSON.stringify({ until })).toString("base64url");
}

/** The timestamp inside a deployment cursor this service issued; anything else is invalid_input. */
export function decodeUntil(cursor: string): number {
  const until = (decode(cursor) as { until?: unknown } | null)?.until;
  if (typeof until === "number" && Number.isSafeInteger(until) && until > 0) return until;
  throw new VercelReadError("invalid_input", HINTS.cursor);
}

/** Project-list cursor: base64url of {"after": "<connection id>"}. */
export function encodeAfter(after: string): string {
  return Buffer.from(JSON.stringify({ after })).toString("base64url");
}

/** The connection id inside a project cursor this service issued; anything else is invalid_input. */
export function decodeAfter(cursor: string): string {
  const after = (decode(cursor) as { after?: unknown } | null)?.after;
  if (typeof after === "string" && UUID.test(after)) return after;
  throw new VercelReadError("invalid_input", HINTS.cursor);
}
