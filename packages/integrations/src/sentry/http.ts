// Sentry's HTTP helpers: the shared ones from http-common.ts raising SentryError (429 waits also read
// X-Sentry-Rate-Limit-Reset), the region hosts, and the next-page cursor from the Link header.

import { createHttpHelpers, retryAfterHeader } from "../http-common.js";
import { SentryError } from "./errors.js";

export { discardBody } from "../http-common.js";

export type SentryRegion = "us" | "de";

/** Region hosts (ADR 0009): API calls use the region's own domain. */
export const DEFAULT_BASE_URLS: Readonly<Record<SentryRegion, string>> = {
  us: "https://us.sentry.io",
  de: "https://de.sentry.io",
};
export const DEFAULT_TIMEOUT_MS = 10_000;

/** `<id>:<offset>:<is_prev>`, as Sentry's pagination docs describe it. */
export const CURSOR = /^[0-9]{1,20}:-?[0-9]{1,20}:[01]$/;

/** Seconds to wait: Retry-After if present, otherwise X-Sentry-Rate-Limit-Reset (epoch seconds) minus now. */
function retryAfter(headers: Headers): number | undefined {
  const seconds = retryAfterHeader(headers);
  if (seconds !== undefined) return seconds;
  const reset = headers.get("x-sentry-rate-limit-reset");
  if (reset !== null && /^\d{1,12}$/.test(reset)) {
    return Math.max(0, Number(reset) - Math.floor(Date.now() / 1000));
  }
  return undefined;
}

export const { send, errorForStatus, readJson } = createHttpHelpers(
  (kind, details) => new SentryError(kind, details),
  retryAfter,
);

/**
 * The cursor of the `rel="next"` link when it has `results="true"`, else null. A next page whose cursor the hub does
 * not recognise is `upstream`: answering null would tell the model the list is complete when it is not.
 */
export function nextCursor(linkHeader: string | null): string | null {
  if (linkHeader === null) return null;
  for (const part of linkHeader.split(",")) {
    if (!/;\s*rel="next"/.test(part) || !/;\s*results="true"/.test(part)) continue;
    const cursor = /;\s*cursor="([^"]*)"/.exec(part)?.[1];
    if (cursor === undefined || !CURSOR.test(cursor)) {
      throw new SentryError("upstream", {
        detail: "unrecognised next-page cursor",
        reason: "unknown_cursor",
      });
    }
    return cursor;
  }
  return null;
}
