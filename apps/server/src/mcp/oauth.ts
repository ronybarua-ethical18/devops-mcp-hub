// Checks Auth0 access tokens for /mcp (signature, issuer, audience, expiry) and describes the hub as an OAuth resource.
// Errors carry fixed text only: jose's messages can quote claims, and nothing from a token may reach a log or a client.

import {
  getOAuthProtectedResourceMetadataUrl,
  OAuthError,
  OAuthErrorCode,
  type AuthInfo,
  type OAuthTokenVerifier,
} from "@modelcontextprotocol/server";
import { errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";

/** The one scope the hub's read tools need. Auth0 puts it in the token's `permissions` claim. */
export const HUB_READ_SCOPE = "hub:read";

export interface OAuthConfig {
  /** The Auth0 issuer, exactly as tokens carry it (https, trailing slash). */
  issuer: string;
  /** The hub's /mcp URL: the audience its tokens are issued for. */
  resource: URL;
}

/** Fetching Auth0's keys failed: an outage, not a bad token, so it must not send clients back to sign-in. */
function isKeyFetchFailure(error: unknown): boolean {
  if (error instanceof errors.JWKSTimeout || error instanceof errors.JWKSInvalid) return true;
  return !(error instanceof errors.JOSEError);
}

function stringClaim(payload: JWTPayload, name: string): string | undefined {
  const value = payload[name];
  return typeof value === "string" && value !== "" ? value : undefined;
}

function scopesOf(payload: JWTPayload): string[] {
  const permissions = payload["permissions"];
  if (Array.isArray(permissions)) {
    return permissions.filter((value): value is string => typeof value === "string");
  }
  const scope = stringClaim(payload, "scope");
  return scope === undefined ? [] : scope.split(" ").filter((value) => value !== "");
}

/** jose-backed verifier for the SDK's bearer helpers; AuthInfo.extra.sub carries the subject. */
export function createJwtVerifier(config: OAuthConfig, keys: JWTVerifyGetKey): OAuthTokenVerifier {
  return {
    async verifyAccessToken(token: string): Promise<AuthInfo> {
      let payload: JWTPayload;
      try {
        ({ payload } = await jwtVerify(token, keys, {
          issuer: config.issuer,
          audience: config.resource.href,
          algorithms: ["RS256"],
          requiredClaims: ["exp", "sub"],
        }));
      } catch (error) {
        if (isKeyFetchFailure(error)) {
          throw new OAuthError(OAuthErrorCode.ServerError, "authorization server unreachable");
        }
        throw new OAuthError(OAuthErrorCode.InvalidToken, "invalid token");
      }
      const sub = stringClaim(payload, "sub");
      if (sub === undefined || payload.exp === undefined) {
        throw new OAuthError(OAuthErrorCode.InvalidToken, "invalid token");
      }
      return {
        token,
        clientId: stringClaim(payload, "client_id") ?? stringClaim(payload, "azp") ?? "",
        scopes: scopesOf(payload),
        expiresAt: payload.exp,
        // jose has checked aud against this value, so the token is for this resource.
        resource: new URL(config.resource.href),
        extra: { sub },
      };
    },
  };
}

/** RFC 9728 document, built from config only (never from the request's Host). */
export function protectedResourceMetadata(config: OAuthConfig): {
  resource: string;
  authorization_servers: string[];
  scopes_supported: string[];
  bearer_methods_supported: string[];
} {
  return {
    resource: config.resource.href,
    authorization_servers: [config.issuer],
    scopes_supported: [HUB_READ_SCOPE],
    bearer_methods_supported: ["header"],
  };
}

/** Where the document is served and advertised in WWW-Authenticate. */
export function metadataUrl(config: OAuthConfig): string {
  return getOAuthProtectedResourceMetadataUrl(config.resource);
}
