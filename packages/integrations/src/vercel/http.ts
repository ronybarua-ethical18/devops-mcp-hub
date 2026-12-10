// Shared low-level Vercel HTTP helpers: send with a timeout and the caller's abort signal, turn bad
// statuses into VercelError, and parse JSON replies with a schema. No token or body ever enters an error.

import type { z } from "zod/v4";
import { VercelError } from "./errors.js";

export const DEFAULT_BASE_URL = "https://api.vercel.com";
export const DEFAULT_TIMEOUT_MS = 10_000;

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

/** The caller's abort wins over the timeout when both fired. */
function abortError(caller: AbortSignal | undefined): VercelError {
  return caller?.aborted === true ? new VercelError("cancelled") : new VercelError("timeout");
}

/** fetch with a hard timeout and the caller's signal. Failures become a VercelError. */
export async function send(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  caller?: AbortSignal,
): Promise<Response> {
  if (caller?.aborted === true) throw new VercelError("cancelled");
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = caller === undefined ? timeout : AbortSignal.any([timeout, caller]);
  try {
    return await fetch(url, { ...init, signal });
  } catch (error) {
    if (isAbort(error) || signal.aborted) throw abortError(caller);
    throw new VercelError("upstream", { detail: "network error" });
  }
}

/**
 * Releases a reply whose body will not be read (a failed status). Without this the connection stays busy until the
 * body is garbage-collected. Not awaited and never throws: the error for the status is what the caller needs.
 */
export function discardBody(response: Response): void {
  response.body?.cancel().catch(() => undefined);
}

/** Map a non-2xx response to a VercelError. */
export function errorForStatus(response: Response): VercelError {
  const { status } = response;
  if (status === 429) {
    const header = response.headers.get("retry-after");
    const seconds = header !== null && /^\d+$/.test(header) ? Number(header) : undefined;
    return new VercelError("rate_limited", {
      status,
      ...(seconds === undefined ? {} : { retryAfterSeconds: seconds }),
    });
  }
  if (status === 401) return new VercelError("unauthorized", { status });
  if (status === 403) return new VercelError("forbidden", { status });
  if (status === 404) return new VercelError("not_found", { status });
  return new VercelError("upstream", { status });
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
    throw new VercelError("upstream", { detail: "reply was not valid JSON" });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new VercelError("upstream", { detail: "unexpected reply shape" });
  return parsed.data;
}
