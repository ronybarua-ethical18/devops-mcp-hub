// Public entry of the Vercel adapter: the client, its types and the error type.
// Everything else in this folder is internal.

export { createVercelClient } from "./client.js";
export type {
  VercelAuth,
  VercelCallOptions,
  VercelClient,
  VercelDeployment,
  VercelProject,
} from "./client.js";
export { VercelError } from "./errors.js";
export type { VercelErrorKind } from "./errors.js";
