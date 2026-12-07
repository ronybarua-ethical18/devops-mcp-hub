// Turns anything a tool or resource read throws into a reply the model can act on: an isError result or a JSON-RPC error.
// Known hub errors keep their fixed message and fix-it hint; anything else is logged and hidden behind fixed text.

import { HubReadError } from "@hub/core";
import {
  type CallToolResult,
  ProtocolError,
  ProtocolErrorCode,
  ResourceNotFoundError,
} from "@modelcontextprotocol/server";

/** Where hidden errors go (the server passes a logger that attaches the trace id). */
export type LogError = (error: unknown, details: { tool: string }) => void;

export const INTERNAL_ERROR_TEXT =
  "The hub hit an internal error while handling this request.\nTry again later. If it keeps failing, ask an admin to check the hub logs.";

/**
 * Hub JSON-RPC codes for resource reads, in the implementation-defined range and clear of the SDK's own
 * (-32002, -32020 to -32022, -32042). -32603 would tell the client the server broke when it did not.
 * Clients branch on these numbers: never renumber or reuse one without a new ADR (see docs/adr/0006-hub-json-rpc-error-codes.md).
 */
export const HUB_ERROR_CODES = {
  /** An admin must act: connect GitHub or Vercel, finish the App install, or fix the hub's access. */
  adminActionRequired: -32090,
  /** Too many calls: the hub's own per-tool limit or GitHub's. data.retryAfterSeconds says how long to wait when known. */
  rateLimited: -32091,
} as const;

/** Fixed text for a tool call or resource read refused by the hub's per-tool, per-org limit. */
export function rateLimitedText(retryAfterSeconds: number): string {
  return `Too many calls to this tool or resource for your org (rate_limited).\nTry again after retryAfterSeconds. retryAfterSeconds: ${retryAfterSeconds}`;
}

/** Fixed text for a call or read the client cancelled: never the error's own message or hint. */
export const CANCELLED_TEXT =
  "The request was cancelled before it finished (cancelled).\nSend it again if you still need the result.";

/** The text the model sees for any thrown value. Known errors keep their fixed message and hint; anything else is logged and hidden. */
export function errorText(error: unknown, name: string, logError: LogError): string {
  if (error instanceof HubReadError) {
    if (error.kind === "cancelled") return CANCELLED_TEXT;
    const wait =
      error.retryAfterSeconds === undefined ? "" : ` retryAfterSeconds: ${error.retryAfterSeconds}`;
    return `${error.message} (${error.kind}).\n${error.hint}${wait}`;
  }
  // Never error.message: an unknown error can carry a URL, a token or a provider reply.
  neverThrows(logError)(error, { tool: name });
  return INTERNAL_ERROR_TEXT;
}

/** Any thrown value -> an isError tool result. */
export function toErrorResult(error: unknown, tool: string, logError: LogError): CallToolResult {
  return { content: [{ type: "text", text: errorText(error, tool, logError) }], isError: true };
}

/**
 * Any thrown value -> a JSON-RPC error for a resource read. The SDK sends a thrown error's message and code as is,
 * so only these fixed-text errors may leave a read. Another org's repo or project gets the same error as a missing one.
 */
export function toResourceError(
  error: unknown,
  uri: string,
  name: string,
  logError: LogError,
): ProtocolError {
  const text = errorText(error, name, logError);
  if (!(error instanceof HubReadError)) {
    return new ProtocolError(ProtocolErrorCode.InternalError, text);
  }
  // kind is a plain string on the shared base, so unknown kinds fall through to InternalError.
  switch (error.kind) {
    case "invalid_input":
      return new ProtocolError(ProtocolErrorCode.InvalidParams, text);
    case "not_found":
    case "repo_not_allowed":
    case "project_not_allowed":
      return new ResourceNotFoundError(uri, text);
    case "not_connected":
    case "no_installation":
    case "forbidden":
    case "unauthorized":
      return new ProtocolError(HUB_ERROR_CODES.adminActionRequired, text);
    case "rate_limited":
      return new ProtocolError(
        HUB_ERROR_CODES.rateLimited,
        text,
        error.retryAfterSeconds === undefined
          ? undefined
          : { retryAfterSeconds: error.retryAfterSeconds },
      );
    case "cancelled":
      // JSON-RPC has no cancelled code; the client that cancelled usually never reads this reply.
      return new ProtocolError(ProtocolErrorCode.InternalError, CANCELLED_TEXT);
    default:
      // timeout, upstream and any kind a later provider adds.
      return new ProtocolError(ProtocolErrorCode.InternalError, text);
  }
}

/** A LogError that swallows its own failure: a thrown logger error would reach the model through the SDK. */
export function neverThrows(logError: LogError): LogError {
  return (error, details) => {
    try {
      logError(error, details);
    } catch {
      // Nothing safe to report: the logger itself is the way out, and its message may hold internals.
    }
  };
}
