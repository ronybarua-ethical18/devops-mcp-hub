// Public entry of the Vercel adapter: the client, its types and the error type.
// Everything else in this folder is internal.

export { MAX_LOG_LINE_CHARS, createVercelClient } from "./client.js";
export type {
  BuildLog,
  VercelAuth,
  VercelCallOptions,
  VercelClient,
  VercelDeployment,
  VercelProject,
} from "./client.js";
export { VercelError } from "./errors.js";
export type { VercelErrorKind } from "./errors.js";
