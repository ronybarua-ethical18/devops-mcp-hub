// Vercel's HTTP helpers: the shared ones from http-common.ts, raising VercelError, with Vercel's base URL and timeout.
// No token or body ever enters an error.

import { createHttpHelpers } from "../http-common.js";
import { VercelError } from "./errors.js";

export { discardBody } from "../http-common.js";

export const DEFAULT_BASE_URL = "https://api.vercel.com";
export const DEFAULT_TIMEOUT_MS = 10_000;

export const { send, errorForStatus, readJson } = createHttpHelpers(
  (kind, details) => new VercelError(kind, details),
);
