// Shared test helpers: a fake Sentry server (msw) with one base URL per region.
// Plain http on purpose, like the Vercel tests; no real Sentry is ever called.

import { setupServer } from "msw/node";

export const server = setupServer();

export const API_US = "http://us.sentry.test";
export const API_DE = "http://de.sentry.test";
