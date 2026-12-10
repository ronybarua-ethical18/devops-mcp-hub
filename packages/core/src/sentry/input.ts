// Input checks for the Sentry tools, the region:org account id, and the cursors this service issues.
// Each check throws a SentryReadError with a fix-it hint; values that pass are safe in a URL or search query.

import type { SentryRegion } from "@hub/integrations";
import { HINTS, SentryReadError } from "./errors.js";

export const SLUG = /^[a-z0-9][a-z0-9_-]{0,49}$/;
export const NUMERIC_ID = /^[1-9][0-9]{0,19}$/;
const RELEASE = /^(?!\.{1,2}$)[^\s"\\/]{1,200}$/;
const ENVIRONMENT = /^[^\s"\\/]{1,64}$/;
const SENTRY_CURSOR = /^[0-9]{1,20}:-?[0-9]{1,20}:[01]$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_ISSUE_LIMIT = 25;
export const MAX_ISSUE_LIMIT = 25;
export const DEFAULT_PROJECT_LIMIT = 20;
export const MAX_PROJECT_LIMIT = 50;
export const MAX_FIRST_SEEN_HOURS = 2160;

function invalid(hint: string): SentryReadError {
  return new SentryReadError("invalid_input", hint);
}

/** "de:acme" → { region: "de", org: "acme" }; anything else → null (that integration is skipped). */
export function parseSentryAccount(
  externalAccountId: string | null,
): { region: SentryRegion; org: string } | null {
  if (externalAccountId === null) return null;
  const match = /^(us|de):([^:]+)$/.exec(externalAccountId);
  const region = match?.[1];
  const org = match?.[2];
  if ((region !== "us" && region !== "de") || org === undefined || !SLUG.test(org)) return null;
  return { region, org };
}

export function checkIssueId(value: string): string {
  if (!NUMERIC_ID.test(value)) throw invalid(HINTS.issue_id);
  return value;
}

/** A project is a slug or a numeric id. */
export function checkProjectRef(value: string): string {
  if (!NUMERIC_ID.test(value) && !SLUG.test(value)) throw invalid(HINTS.project);
  return value;
}

export function checkRelease(value: string | undefined): string | undefined {
  if (value !== undefined && !RELEASE.test(value)) throw invalid(HINTS.release);
  return value;
}

export function checkEnvironment(value: string | undefined): string | undefined {
  if (value !== undefined && !ENVIRONMENT.test(value)) throw invalid(HINTS.environment);
  return value;
}

export function checkHours(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 1 || value > MAX_FIRST_SEEN_HOURS) {
    throw invalid(HINTS.hours);
  }
  return value;
}

export function checkLimit(value: number | undefined, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw invalid(
      max === MAX_ISSUE_LIMIT ? HINTS.limit : `limit must be a whole number from 1 to ${max}.`,
    );
  }
  return value;
}

function decode(cursor: string): unknown {
  try {
    return JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

/** Issue-list cursor: base64url of {"c": "<Sentry cursor>"}. */
export function encodeIssueCursor(cursor: string): string {
  return Buffer.from(JSON.stringify({ c: cursor })).toString("base64url");
}

export function decodeIssueCursor(cursor: string): string {
  const c = (decode(cursor) as { c?: unknown } | null)?.c;
  if (typeof c === "string" && SENTRY_CURSOR.test(c)) return c;
  throw invalid(HINTS.cursor);
}

/** Project-list cursor: base64url of {"after": "<connection id>"}. */
export function encodeAfter(after: string): string {
  return Buffer.from(JSON.stringify({ after })).toString("base64url");
}

export function decodeAfter(cursor: string): string {
  const after = (decode(cursor) as { after?: unknown } | null)?.after;
  if (typeof after === "string" && UUID.test(after)) return after;
  throw invalid(HINTS.cursor);
}

/** A provider date as ISO 8601, or null when it does not parse. */
export function isoOrNull(value: string | null): string | null {
  if (value === null) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** A short lowercase word (Sentry's level, status, platform), or null: these go out as trusted fields. */
export function wordOrNull(value: string | null): string | null {
  return value !== null && /^[a-z][a-z0-9_-]{0,31}$/.test(value) ? value : null;
}
