// Public entry of the Sentry services: the read service, the connect function, the error and the output bounds.
// Input helpers stay internal, except the account parser, which server wiring and tests use.

export { createSentryReadService } from "./service.js";
export type {
  IssueDetail,
  IssueList,
  SentryProjectList,
  SentryReadDeps,
  SentryReadService,
} from "./service.js";
export { parseSentryAccount } from "./input.js";
export {
  boundEvent,
  DROPPED_TAG_KEYS,
  MAX_EXCEPTIONS,
  MAX_FRAMES,
  MAX_TAGS,
  MAX_VALUE_CHARS,
} from "./trace.js";
export type { BoundedEvent, BoundedException, BoundedFrame } from "./trace.js";
export { SentryReadError } from "./errors.js";
export type { SentryReadErrorKind } from "./errors.js";
export { connectSentry, MAX_CONNECT_SENTRY_PROJECTS } from "./connect.js";
export type { ConnectSentryDeps } from "./connect.js";
