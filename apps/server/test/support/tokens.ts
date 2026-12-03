// Test helper: a fake Auth0 issuer with a local RS256 key pair, so tests can sign hub access tokens without Auth0.
// Also a fake identity repo that maps subjects to callers and records which clients connected.

import type { CallerIdentity, IdentityRepo } from "@hub/db";
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWK,
  type JWTPayload,
  type JWTVerifyGetKey,
} from "jose";
import { HUB_READ_SCOPE, type OAuthConfig } from "../../src/mcp/oauth.js";

export const testOAuthConfig: OAuthConfig = {
  issuer: "https://tenant.us.auth0.com/",
  resource: new URL("http://localhost:4000/mcp"),
};

export const TEST_CLIENT_ID = "https://client.example/cimd.json";

export interface TestIssuer {
  keys: JWTVerifyGetKey;
  /** Signs a token as Auth0 would for the hub; `claims` override defaults, undefined removes one. */
  sign(claims?: Record<string, unknown>): Promise<string>;
}

export async function createTestIssuer(config: OAuthConfig = testOAuthConfig): Promise<TestIssuer> {
  const pair = await generateKeyPair("RS256", { extractable: true });
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const keys = createLocalJWKSet({ keys: [jwk] });
  return {
    keys,
    async sign(claims = {}) {
      const now = Math.floor(Date.now() / 1000);
      const payload: Record<string, unknown> = {
        iss: config.issuer,
        aud: config.resource.href,
        sub: "auth0|u1",
        exp: now + 300,
        iat: now,
        permissions: [HUB_READ_SCOPE],
        azp: TEST_CLIENT_ID,
        ...claims,
      };
      for (const [name, value] of Object.entries(payload)) {
        if (value === undefined) delete payload[name];
      }
      return new SignJWT(payload as JWTPayload)
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .sign(pair.privateKey);
    },
  };
}

/** Subjects map to callers; `recorded` lists client ids; `failRecord` makes recordClient reject. */
export function fakeIdentity(
  callers: Record<string, CallerIdentity>,
  options: { failRecord?: boolean } = {},
): IdentityRepo & { recorded: string[] } {
  const recorded: string[] = [];
  return {
    recorded,
    findCaller: async (subject) => callers[subject] ?? null,
    recordClient: async (clientId) => {
      if (options.failRecord === true) throw new Error("database unavailable");
      recorded.push(clientId);
    },
  };
}
