// Low-level Sentry HTTP helpers: send with a timeout and the caller's abort signal, turn bad statuses
// into SentryError, parse JSON replies with a schema, and read the next-page cursor from the Link header.

import type { z } from "zod/v4";
import { SentryError } from "./errors.js";

export type SentryRegion = "us" | "de";

/** Region hosts (ADR 0009): API calls use the region's own domain. */
export const DEFAULT_BASE_URLS: Readonly<Record<SentryRegion, string>> = {
  us: "https://us.sentry.io",
  de: "https://de.sentry.io",
};
export const DEFAULT_TIMEOUT_MS = 10_000;

/** `<id>:<offset>:<is_prev>`, as Sentry's pagination docs describe it. */
export const CURSOR = /^[0-9]{1,20}:-?[0-9]{1,20}:[01]$/;

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

/** The caller's abort wins over the timeout when both fired. */
function abortError(caller: AbortSignal | undefined): SentryError {
  return caller?.aborted === true ? new SentryError("cancelled") : new SentryError("timeout");
}

/** fetch with a hard timeout and the caller's signal. Failures become a SentryError. */
export async function send(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  caller?: AbortSignal,
): Promise<Response> {
  if (caller?.aborted === true) throw new SentryError("cancelled");
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = caller === undefined ? timeout : AbortSignal.any([timeout, caller]);
  try {
    return await fetch(url, { ...init, signal });
  } catch (error) {
    if (isAbort(error) || signal.aborted) throw abortError(caller);
    throw new SentryError("upstream", { detail: "network error" });
  }
}

/** Releases a reply whose body will not be read, so its connection is freed at once. Never throws. */
export function discardBody(response: Response): void {
  response.body?.cancel().catch(() => undefined);
}

/** Seconds to wait: Retry-After if present, otherwise X-Sentry-Rate-Limit-Reset (epoch seconds) minus now. */
function retryAfter(headers: Headers): number | undefined {
  const header = headers.get("retry-after");
  if (header !== null && /^\d{1,6}$/.test(header)) return Number(header);
  const reset = headers.get("x-sentry-rate-limit-reset");
  if (reset !== null && /^\d{1,12}$/.test(reset)) {
    return Math.max(0, Number(reset) - Math.floor(Date.now() / 1000));
  }
  return undefined;
}

/** Map a non-2xx response to a SentryError. */
export function errorForStatus(response: Response): SentryError {
  const { status } = response;
  if (status === 429) {
    const seconds = retryAfter(response.headers);
    return new SentryError("rate_limited", {
      status,
      ...(seconds === undefined ? {} : { retryAfterSeconds: seconds }),
    });
  }
  if (status === 401) return new SentryError("unauthorized", { status });
  if (status === 403) return new SentryError("forbidden", { status });
  if (status === 404) return new SentryError("not_found", { status });
  return new SentryError("upstream", { status });
}

/** Read a 2xx body as JSON and check it against `schema`. Anything else is an upstream error. */
export async function readJson<S extends z.ZodType>(
  response: Response,
  schema: S,
  caller?: AbortSignal,
): Promise<z.output<S>> {
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    if (isAbort(error)) throw abortError(caller);
    throw new SentryError("upstream", { detail: "reply was not valid JSON" });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new SentryError("upstream", { detail: "unexpected reply shape" });
  return parsed.data;
}

/** The cursor of the `rel="next"` link when it has `results="true"`, else null. */
export function nextCursor(linkHeader: string | null): string | null {
  if (linkHeader === null) return null;
  for (const part of linkHeader.split(",")) {
    if (!/;\s*rel="next"/.test(part) || !/;\s*results="true"/.test(part)) continue;
    const cursor = /;\s*cursor="([^"]*)"/.exec(part)?.[1];
    return cursor !== undefined && CURSOR.test(cursor) ? cursor : null;
  }
  return null;
}
