// Tests for the /mcp auth gates: the Auth0 token gate's 401, 403 and 500 answers, and which gate the server picks.
// Proves a client finds the metadata URL from a 401, unknown users get 403 (no sign-in loop), and tokens never reach logs.

import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@hub/db";
import { errors, type JWTVerifyGetKey } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { mcpGateFor } from "../src/deps.js";
import { loadEnv } from "../src/env.js";
import {
  createDevAuthenticator,
  createOAuthGate,
  gateFrom,
  type GateResult,
  type McpAuthenticator,
} from "../src/mcp/auth.js";
import { createJwtVerifier } from "../src/mcp/oauth.js";
import {
  createTestIssuer,
  fakeIdentity,
  TEST_CLIENT_ID,
  testOAuthConfig,
  type TestIssuer,
} from "./support/tokens.js";

const METADATA = "http://localhost:4000/.well-known/oauth-protected-resource/mcp";
const userA = { userId: "user-a", orgId: "11111111-1111-4111-8111-111111111111" };

let issuer: TestIssuer;
beforeAll(async () => {
  issuer = await createTestIssuer();
});

function gate(
  options: { identity?: ReturnType<typeof fakeIdentity>; keys?: JWTVerifyGetKey } = {},
) {
  const identity = options.identity ?? fakeIdentity({ "auth0|u1": userA });
  const logAuthFailure = vi.fn();
  const g = createOAuthGate({
    config: testOAuthConfig,
    verifier: createJwtVerifier(testOAuthConfig, options.keys ?? issuer.keys),
    identity,
    logAuthFailure,
  });
  return { gate: g, identity, logAuthFailure };
}

function request(authorization?: string): Request {
  const headers = new Headers();
  if (authorization !== undefined) headers.set("authorization", authorization);
  return new Request("http://localhost:4000/mcp", { method: "POST", headers });
}

function refused(result: GateResult): Response {
  if (result.ok) throw new Error("expected the gate to refuse");
  return result.response;
}

describe("createOAuthGate", () => {
  it("no Authorization header → 401 with resource_metadata in WWW-Authenticate", async () => {
    const response = refused(await gate().gate.check(request()));
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(`resource_metadata="${METADATA}"`);
  });

  it.each(["Basic dXNlcjpwYXNz", "Bearer ", "Bearer", "bearer"])(
    "%j → 401 with the metadata URL, not 500",
    async (header) => {
      const response = refused(await gate().gate.check(request(header)));
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain(METADATA);
    },
  );

  it("invalid token → 401 invalid_token", async () => {
    const token = await issuer.sign({ aud: "http://localhost:4000/other" });
    const response = refused(await gate().gate.check(request(`Bearer ${token}`)));
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("missing hub:read → 403 insufficient_scope", async () => {
    const token = await issuer.sign({ permissions: [] });
    const response = refused(await gate().gate.check(request(`Bearer ${token}`)));
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
  });

  it("unknown subject → 403 account_not_set_up, not 401", async () => {
    const token = await issuer.sign({ sub: "auth0|stranger" });
    const response = refused(await gate().gate.check(request(`Bearer ${token}`)));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "account_not_set_up",
      error_description: "This account is not set up on this hub.",
    });
  });

  it("user without membership → 403", async () => {
    // fakeIdentity returns null for a user with no org, exactly as the real lookup does.
    const token = await issuer.sign({ sub: "auth0|no-org" });
    const response = refused(await gate().gate.check(request(`Bearer ${token}`)));
    expect(response.status).toBe(403);
  });

  it("valid token → caller from the identity repo and expiresAt from exp", async () => {
    const exp = Math.floor(Date.now() / 1000) + 120;
    const token = await issuer.sign({ exp });
    const result = await gate().gate.check(request(`Bearer ${token}`));
    expect(result).toEqual({ ok: true, caller: userA, expiresAt: exp });
  });

  it("JWKS unreachable → 500 server_error", async () => {
    const down: JWTVerifyGetKey = () => Promise.reject(new errors.JWKSTimeout());
    const token = await issuer.sign();
    const response = refused(await gate({ keys: down }).gate.check(request(`Bearer ${token}`)));
    expect(response.status).toBe(500);
  });

  it("records the client, and a recording failure still lets the request through", async () => {
    const token = await issuer.sign();
    const ok = gate();
    await ok.gate.check(request(`Bearer ${token}`));
    await vi.waitFor(() => expect(ok.identity.recorded).toEqual([TEST_CLIENT_ID]));

    const failing = gate({ identity: fakeIdentity({ "auth0|u1": userA }, { failRecord: true }) });
    const result = await failing.gate.check(request(`Bearer ${token}`));
    expect(result.ok).toBe(true);
    await vi.waitFor(() =>
      expect(failing.logAuthFailure).toHaveBeenCalledWith("client_record_failed", {
        clientId: TEST_CLIENT_ID,
      }),
    );
    expect(JSON.stringify(failing.logAuthFailure.mock.calls)).not.toContain(token);
  });

  it("logs the reason of a refusal, never the token", async () => {
    const token = await issuer.sign({ iss: "https://evil.example/" });
    const { gate: g, logAuthFailure } = gate();
    await g.check(request(`Bearer ${token}`));
    expect(logAuthFailure).toHaveBeenCalledWith("invalid_token", {});
    expect(JSON.stringify(logAuthFailure.mock.calls)).not.toContain(token);
  });
});

describe("gateFrom", () => {
  it("gateFrom(dev) → caller; gateFrom(refusing) → 401 unauthenticated", async () => {
    await expect(gateFrom(createDevAuthenticator(userA)).check(request())).resolves.toEqual({
      ok: true,
      caller: userA,
    });
    const refusing: McpAuthenticator = { authenticate: async () => null };
    const response = refused(await gateFrom(refusing).check(request()));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
  });
});

describe("mcpGateFor", () => {
  const base = {
    NODE_ENV: "development",
    DATABASE_URL: "postgresql://user:pw@db.example.com/hub",
    HUB_MASTER_KEY: randomBytes(32).toString("base64"),
  };
  const devAuth = { DEV_AUTH_ORG_ID: userA.orgId, DEV_AUTH_USER_ID: userA.orgId };
  const auth0 = {
    AUTH0_ISSUER: testOAuthConfig.issuer,
    MCP_RESOURCE_URL: testOAuthConfig.resource.href,
  };
  // No query runs in these cases: a request without a token is refused before any lookup.
  const prisma = {} as PrismaClient;

  it("ignores DEV_AUTH when Auth0 is configured", async () => {
    const g = mcpGateFor(loadEnv({ ...base, ...devAuth, ...auth0 }), prisma, () => undefined);
    const response = refused(
      (await g?.check(request())) ?? { ok: false, response: new Response() },
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(METADATA);
  });

  it("uses DEV_AUTH when Auth0 is not configured", async () => {
    const g = mcpGateFor(loadEnv({ ...base, ...devAuth }), prisma, () => undefined);
    await expect(g?.check(request())).resolves.toEqual({
      ok: true,
      caller: { orgId: userA.orgId, userId: userA.orgId },
    });
  });

  it("has no gate with neither", () => {
    expect(mcpGateFor(loadEnv(base), prisma, () => undefined)).toBeUndefined();
  });
});
