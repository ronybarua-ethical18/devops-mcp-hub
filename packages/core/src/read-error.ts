// Shared base for the read services' errors (GitHub, Vercel, Sentry), and the per-call context a tool call passes in.
// The MCP layer maps any HubReadError the same way: fixed message, kind, fix-it hint, optional retry delay.

export class HubReadError extends Error {
  readonly kind: string;
  /** Fix-it text for the model: what to do next. */
  readonly hint: string;
  readonly retryAfterSeconds: number | undefined;

  constructor(kind: string, message: string, hint: string, retryAfterSeconds?: number) {
    super(message);
    this.name = "HubReadError";
    this.kind = kind;
    this.hint = hint;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** One tool call or resource read: its abort signal and a way to report progress to the client. */
export interface CallContext {
  signal: AbortSignal;
  progress(done: number, total?: number, message?: string): void;
}
