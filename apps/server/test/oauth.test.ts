// Tests for oauth.ts: the Auth0 JWT verifier and the protected resource metadata, with a local key pair (no real Auth0).
// Proves every bad token is refused as invalid_token, an unreachable Auth0 is server_error, and errors never echo tokens.

import { OAuthError } from "@modelcontextprotocol/server";
import {
  createLocalJWKSet,
  errors,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWK,
  type JWTPayload,
  type JWTVerifyGetKey,
} from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import {
  createJwtVerifier,
  HUB_READ_SCOPE,
  metadataUrl,
  protectedResourceMetadata,
  type OAuthConfig,
} from "../src/mcp/oauth.js";

const config: OAuthConfig = {
  issuer: "https://tenant.us.auth0.com/",
  resource: new URL("http://localhost:4000/mcp"),
};
const CIMD = "https://client.example/cimd.json";

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;
let good: KeyPair;
let other: KeyPair;
let keys: JWTVerifyGetKey;

beforeAll(async () => {
  good = await generateKeyPair("RS256", { extractable: true });
  other = await generateKeyPair("RS256", { extractable: true });
  const jwk: JWK = { ...(await exportJWK(good.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  keys = createLocalJWKSet({ keys: [jwk] });
});

function now(): number {
  return Math.floor(Date.now() / 1000);
}

/** A token as Auth0 would issue it for the hub; `claims` override or (with undefined) remove defaults. */
async function sign(
  claims: Record<string, unknown> = {},
  opts: { key?: KeyPair; kid?: string } = {},
): Promise<string> {
  const payload: Record<string, unknown> = {
    iss: config.issuer,
    aud: config.resource.href,
    sub: "auth0|u1",
    exp: now() + 300,
    iat: now(),
    permissions: [HUB_READ_SCOPE],
    azp: CIMD,
    ...claims,
  };
  for (const [name, value] of Object.entries(payload)) {
    if (value === undefined) delete payload[name];
  }
  return new SignJWT(payload as JWTPayload)
    .setProtectedHeader({ alg: "RS256", kid: opts.kid ?? "k1" })
    .sign((opts.key ?? good).privateKey);
}

async function oauthCode(token: string, getKey: JWTVerifyGetKey = keys): Promise<string> {
  try {
    await createJwtVerifier(config, getKey).verifyAccessToken(token);
  } catch (error) {
    if (error instanceof OAuthError) return error.code;
    throw error;
  }
  throw new Error("expected the token to be refused");
}

describe("createJwtVerifier", () => {
  it("accepts a valid token and maps sub, client id, scopes, expiry and resource", async () => {
    const exp = now() + 300;
    const token = await sign({ exp });
    const info = await createJwtVerifier(config, keys).verifyAccessToken(token);
    expect(info).toMatchObject({
      token,
      clientId: CIMD,
      scopes: [HUB_READ_SCOPE],
      expiresAt: exp,
      extra: { sub: "auth0|u1" },
    });
    expect(info.resource?.href).toBe("http://localhost:4000/mcp");
  });

  it("accepts an audience array that contains the resource", async () => {
    const token = await sign({ aud: [config.resource.href, `${config.issuer}userinfo`] });
    await expect(createJwtVerifier(config, keys).verifyAccessToken(token)).resolves.toBeDefined();
  });

  it("prefers a client_id claim over azp", async () => {
    const token = await sign({ client_id: "https://other.example/cimd.json" });
    const info = await createJwtVerifier(config, keys).verifyAccessToken(token);
    expect(info.clientId).toBe("https://other.example/cimd.json");
  });

  it("reads scopes from a space-separated scope claim when permissions is absent", async () => {
    const token = await sign({ permissions: undefined, scope: "openid hub:read" });
    const info = await createJwtVerifier(config, keys).verifyAccessToken(token);
    expect(info.scopes).toEqual(["openid", "hub:read"]);
  });

  it("refuses a bad signature", async () => {
    expect(await oauthCode(await sign({}, { key: other }))).toBe("invalid_token");
  });

  it("refuses a key id not in the JWKS", async () => {
    expect(await oauthCode(await sign({}, { kid: "unknown" }))).toBe("invalid_token");
  });

  it("refuses the wrong issuer", async () => {
    expect(await oauthCode(await sign({ iss: "https://evil.example/" }))).toBe("invalid_token");
  });

  it("refuses the wrong audience", async () => {
    expect(await oauthCode(await sign({ aud: "http://localhost:4000/other" }))).toBe(
      "invalid_token",
    );
  });

  it("refuses an expired token", async () => {
    expect(await oauthCode(await sign({ exp: now() - 60 }))).toBe("invalid_token");
  });

  it("refuses a token without exp", async () => {
    expect(await oauthCode(await sign({ exp: undefined }))).toBe("invalid_token");
  });

  it("refuses a token without sub", async () => {
    expect(await oauthCode(await sign({ sub: undefined }))).toBe("invalid_token");
  });

  it("refuses alg none", async () => {
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsigned = `${part({ alg: "none", typ: "JWT" })}.${part({
      iss: config.issuer,
      aud: config.resource.href,
      sub: "auth0|u1",
      exp: now() + 300,
      permissions: [HUB_READ_SCOPE],
    })}.`;
    expect(await oauthCode(unsigned)).toBe("invalid_token");
  });

  it("refuses HS256 signed with the public key", async () => {
    const publicPem = Buffer.from(JSON.stringify(await exportJWK(good.publicKey)));
    const forged = await new SignJWT({
      iss: config.issuer,
      aud: config.resource.href,
      sub: "auth0|u1",
      exp: now() + 300,
      permissions: [HUB_READ_SCOPE],
    })
      .setProtectedHeader({ alg: "HS256", kid: "k1" })
      .sign(publicPem);
    expect(await oauthCode(forged)).toBe("invalid_token");
  });

  it("maps a JWKS timeout to server_error, not invalid_token", async () => {
    const timeout: JWTVerifyGetKey = () => Promise.reject(new errors.JWKSTimeout());
    expect(await oauthCode(await sign(), timeout)).toBe("server_error");
  });

  it("maps a network failure fetching the JWKS to server_error", async () => {
    const down: JWTVerifyGetKey = () => Promise.reject(new TypeError("fetch failed"));
    expect(await oauthCode(await sign(), down)).toBe("server_error");
  });

  it("never puts the token or claims in the error message", async () => {
    const token = await sign({ iss: "https://evil-issuer-marker.example/", sub: "auth0|marker" });
    try {
      await createJwtVerifier(config, keys).verifyAccessToken(token);
      throw new Error("expected a refusal");
    } catch (error) {
      const text = `${String(error)} ${(error as Error).stack ?? ""}`;
      expect(text).not.toContain(token);
      expect(text).not.toContain("evil-issuer-marker");
      expect(text).not.toContain("auth0|marker");
    }
  });
});

describe("protected resource metadata", () => {
  it("builds the metadata document and URL from config", () => {
    expect(protectedResourceMetadata(config)).toEqual({
      resource: "http://localhost:4000/mcp",
      authorization_servers: ["https://tenant.us.auth0.com/"],
      scopes_supported: ["hub:read"],
      bearer_methods_supported: ["header"],
    });
    expect(metadataUrl(config)).toBe(
      "http://localhost:4000/.well-known/oauth-protected-resource/mcp",
    );
  });
});
