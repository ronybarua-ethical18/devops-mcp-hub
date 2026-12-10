// The one error type the Sentry adapter throws, with a short "kind" the layers above can act on.
// Messages are fixed text: Sentry's reply body and the token are never copied into an error.

export type SentryErrorKind =
  | "invalid_input"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "timeout"
  | "cancelled"
  | "upstream";

const MESSAGES: Record<SentryErrorKind, string> = {
  invalid_input: "Invalid input for a Sentry call",
  unauthorized: "Sentry rejected the token",
  forbidden: "Sentry denied access to this resource",
  not_found: "Sentry resource not found, or the token cannot see it",
  rate_limited: "Sentry rate limit reached",
  timeout: "Sentry did not answer in time",
  cancelled: "The Sentry call was cancelled",
  upstream: "Sentry returned an unexpected result",
};

/** Why an `upstream` error happened, when the layers above should answer it differently. */
export type SentryErrorReason = "unknown_cursor";

export class SentryError extends Error {
  readonly kind: SentryErrorKind;
  readonly reason: SentryErrorReason | undefined;
  readonly status: number | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    kind: SentryErrorKind,
    details: {
      status?: number;
      retryAfterSeconds?: number;
      detail?: string;
      reason?: SentryErrorReason;
    } = {},
  ) {
    super(details.detail === undefined ? MESSAGES[kind] : `${MESSAGES[kind]}: ${details.detail}`);
    this.name = "SentryError";
    this.kind = kind;
    this.status = details.status;
    this.retryAfterSeconds = details.retryAfterSeconds;
    this.reason = details.reason;
  }
}
