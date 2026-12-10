// End-to-end tests for `index.ts` over HTTP: spawns the real server process (no database needed) and checks that the
// dev-only connect routes exist with dev auth and answer with their own fixed text, and do not exist without it.

import { spawn } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const ENTRY = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";

const children: Array<ReturnType<typeof spawn>> = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
});

/** A port nothing is listening on right now (PORT=0 is refused by the env check). */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/** Starts the server on a free port and resolves with its base URL once it answers. */
async function start(withDevAuth: boolean): Promise<string> {
  const port = await freePort();
  const child = spawn(process.execPath, ["--import", "tsx", ENTRY], {
    env: {
      PATH: process.env["PATH"] ?? "",
      NODE_ENV: "test",
      LOG_LEVEL: "info",
      PORT: String(port),
      DATABASE_URL: "postgresql://hub:x@127.0.0.1:9/hub",
      HUB_MASTER_KEY: randomBytes(32).toString("base64"),
      ...(withDevAuth && { DEV_AUTH_ORG_ID: ORG, DEV_AUTH_USER_ID: USER }),
    },
  });
  children.push(child);
  const base = `http://127.0.0.1:${port}`;
  const up = () =>
    fetch(`${base}/health-probe`).then(
      () => true,
      () => false,
    );
  await expect.poll(up, { timeout: 15_000, interval: 200 }).toBe(true);
  return base;
}

const badJson = (base: string, path: string) =>
  fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });

describe("index.ts over HTTP", { timeout: 30_000 }, () => {
  it("with dev auth, both connect routes exist and refuse a bad body with their own fixed text", async () => {
    const base = await start(true);
    const sentry = await badJson(base, "/sentry/connect");
    expect([sentry.status, await sentry.text()]).toEqual([
      400,
      "The request body is not valid. Send JSON with token, region (us or de), organization and projects.",
    ]);
    const vercel = await badJson(base, "/vercel/connect");
    expect([vercel.status, await vercel.text()]).toEqual([
      400,
      "The request body is not valid. Send JSON with token, projects and, for a team, teamId.",
    ]);
  });

  it("without dev auth, neither connect route exists", async () => {
    const base = await start(false);
    for (const path of ["/sentry/connect", "/vercel/connect"]) {
      const res = await fetch(`${base}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(res.status, path).toBe(404);
    }
  });
});
