// Shared test helpers: a fake Vercel server (msw) and its base URL.
// Plain http on purpose, like the GitHub tests (see test/github/msw.ts); no real Vercel is ever called.

import { setupServer } from "msw/node";

export const server = setupServer();

export const API = "http://api.vercel.test";
