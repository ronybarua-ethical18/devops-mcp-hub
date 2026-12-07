// The one error type the Vercel adapter throws, with a short "kind" the layers above can act on.
// Messages are fixed text: Vercel's reply body and the token are never copied into an error.

export type VercelErrorKind =
  | "invalid_input"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "timeout"
  | "cancelled"
  | "upstream";

const MESSAGES: Record<VercelErrorKind, string> = {
  invalid_input: "Invalid input for a Vercel call",
  unauthorized: "Vercel rejected the token",
  forbidden: "Vercel denied access to this resource",
  not_found: "Vercel resource not found, or the token cannot see it",
  rate_limited: "Vercel rate limit reached",
  timeout: "Vercel did not answer in time",
  cancelled: "The Vercel call was cancelled",
  upstream: "Vercel returned an unexpected result",
};

export class VercelError extends Error {
  readonly kind: VercelErrorKind;
  readonly status: number | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    kind: VercelErrorKind,
    details: { status?: number; retryAfterSeconds?: number; detail?: string } = {},
  ) {
    super(details.detail === undefined ? MESSAGES[kind] : `${MESSAGES[kind]}: ${details.detail}`);
    this.name = "VercelError";
    this.kind = kind;
    this.status = details.status;
    this.retryAfterSeconds = details.retryAfterSeconds;
  }
}
