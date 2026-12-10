// Public entry of the Sentry adapter: the client, its types and the error type.
// Everything else in this folder is internal.

export { createSentryClient, MAX_FIRST_SEEN_HOURS } from "./client.js";
export type {
  ListIssuesQuery,
  SentryAuth,
  SentryCallOptions,
  SentryClient,
  SentryEvent,
  SentryException,
  SentryFrame,
  SentryIssue,
  SentryProject,
  SentryRegion,
} from "./client.js";
export { SentryError } from "./errors.js";
export type { SentryErrorReason } from "./errors.js";
export type { SentryErrorKind } from "./errors.js";
