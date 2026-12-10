// Provider-neutral HTTP helpers for the REST adapters (Vercel, Sentry): send with a timeout and the caller's abort
// signal, release unread bodies, map bad statuses to the provider's own error, and parse JSON replies with a schema.

import type { z } from "zod/v4";

/** The error kinds these helpers raise; every provider's error type has at least these. */
export type HttpErrorKind =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "timeout"
  | "cancelled"
  | "upstream";

export interface HttpErrorDetails {
  status?: number;
  retryAfterSeconds?: number;
  detail?: string;
}

export interface HttpHelpers<E extends Error> {
  send(url: string, init: RequestInit, timeoutMs: number, caller?: AbortSignal): Promise<Response>;
  errorForStatus(response: Response): E;
  readJson<S extends z.ZodType>(
    response: Response,
    schema: S,
    caller?: AbortSignal,
  ): Promise<z.output<S>>;
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

/**
 * Releases a reply whose body will not be read (a failed status). Without this the connection stays busy until the
 * body is garbage-collected. Not awaited and never throws: the error for the status is what the caller needs.
 */
export function discardBody(response: Response): void {
  response.body?.cancel().catch(() => undefined);
}

/** Seconds from a numeric Retry-After header, else undefined. */
export function retryAfterHeader(headers: Headers): number | undefined {
  const header = headers.get("retry-after");
  return header !== null && /^\d{1,6}$/.test(header) ? Number(header) : undefined;
}

/**
 * Builds the helpers around one provider's error type. `retryAfter` reads the wait from a 429 reply's headers.
 * No token, URL or body ever enters an error: only the kind, the status and a fixed detail.
 */
export function createHttpHelpers<E extends Error>(
  makeError: (kind: HttpErrorKind, details?: HttpErrorDetails) => E,
  retryAfter: (headers: Headers) => number | undefined = retryAfterHeader,
): HttpHelpers<E> {
  /** The caller's abort wins over the timeout when both fired. */
  const abortError = (caller: AbortSignal | undefined): E =>
    caller?.aborted === true ? makeError("cancelled") : makeError("timeout");

  return {
    async send(url, init, timeoutMs, caller) {
      if (caller?.aborted === true) throw makeError("cancelled");
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = caller === undefined ? timeout : AbortSignal.any([timeout, caller]);
      try {
        return await fetch(url, { ...init, signal });
      } catch (error) {
        if (isAbort(error) || signal.aborted) throw abortError(caller);
        throw makeError("upstream", { detail: "network error" });
      }
    },

    errorForStatus(response) {
      const { status } = response;
      if (status === 429) {
        const seconds = retryAfter(response.headers);
        return makeError("rate_limited", {
          status,
          ...(seconds === undefined ? {} : { retryAfterSeconds: seconds }),
        });
      }
      if (status === 401) return makeError("unauthorized", { status });
      if (status === 403) return makeError("forbidden", { status });
      if (status === 404) return makeError("not_found", { status });
      return makeError("upstream", { status });
    },

    async readJson(response, schema, caller) {
      let body: unknown;
      try {
        body = await response.json();
      } catch (error) {
        if (isAbort(error)) throw abortError(caller);
        throw makeError("upstream", { detail: "reply was not valid JSON" });
      }
      const parsed = schema.safeParse(body);
      if (!parsed.success) throw makeError("upstream", { detail: "unexpected reply shape" });
      return parsed.data;
    },
  };
}
