// Who is calling: /mcp's auth gate turns a request into the caller's org and user, or a ready 401, 403 or 500 answer.
// The OAuth gate checks Auth0 tokens and maps their subject to a user; the dev authenticator stays for /github/* and dev.

import type { IdentityRepo } from "@hub/db";
import {
  bearerAuthChallengeResponse,
  OAuthError,
  verifyBearerToken,
  type OAuthTokenVerifier,
} from "@modelcontextprotocol/server";
import { HUB_READ_SCOPE, metadataUrl, type OAuthConfig } from "./oauth.js";

/** The verified caller. Tools get the org from here, never from their arguments. */
export interface Caller {
  orgId: string;
  userId: string;
}

export interface McpAuthenticator {
  /** The caller, or null when the request is not authenticated. */
  authenticate(request: Request): Promise<Caller | null>;
}

/** Local development only: every request is this caller. env.ts refuses it outside development and test. */
export function createDevAuthenticator(caller: Caller): McpAuthenticator {
  const fixed: Caller = { orgId: caller.orgId, userId: caller.userId };
  return { authenticate: () => Promise.resolve(fixed) };
}

/** A caller (with the token's expiry, if any), or the HTTP answer to send instead. */
export type GateResult =
  { ok: true; caller: Caller; expiresAt?: number } | { ok: false; response: Response };

export interface McpGate {
  check(request: Request): Promise<GateResult>;
}

const UNAUTHENTICATED = { error: "unauthenticated" } as const;

/** Wraps a Caller | null authenticator (dev auth): null → 401 {"error":"unauthenticated"}. */
export function gateFrom(authenticator: McpAuthenticator): McpGate {
  return {
    async check(request) {
      const caller = await authenticator.authenticate(request);
      if (caller === null)
        return { ok: false, response: Response.json(UNAUTHENTICATED, { status: 401 }) };
      return { ok: true, caller };
    },
  };
}

export interface OAuthGateDeps {
  config: OAuthConfig;
  verifier: OAuthTokenVerifier;
  identity: IdentityRepo;
  /** Reason and client id only; never the token. */
  logAuthFailure: (reason: string, details: { clientId?: string }) => void;
}

const NOT_SET_UP = {
  error: "account_not_set_up",
  error_description: "This account is not set up on this hub.",
} as const;

// A header that isn't "Bearer <token>" is treated as missing, so it gets the same 401 challenge (never a 400).
const BEARER = /^Bearer\s+\S+$/i;

/**
 * Auth0 tokens only. A bad or missing token is 401 with the metadata URL; a missing scope 403; a valid token whose
 * subject has no user or org 403 (a 401 would send the client back to sign-in forever); Auth0 unreachable 500.
 */
export function createOAuthGate(deps: OAuthGateDeps): McpGate {
  const { config, verifier, identity, logAuthFailure } = deps;
  const resourceMetadataUrl = metadataUrl(config);
  const requiredScopes = [HUB_READ_SCOPE];
  return {
    async check(request) {
      const header = request.headers.get("authorization");
      let info;
      try {
        info = await verifyBearerToken(header !== null && BEARER.test(header) ? header : null, {
          verifier,
          expectedResource: config.resource,
          requiredScopes,
          resourceMetadataUrl,
        });
      } catch (error) {
        logAuthFailure(error instanceof OAuthError ? error.code : "server_error", {});
        return {
          ok: false,
          response: bearerAuthChallengeResponse(error, { requiredScopes, resourceMetadataUrl }),
        };
      }
      const sub = info.extra?.["sub"];
      const caller = typeof sub === "string" ? await identity.findCaller(sub) : null;
      const clientId = info.clientId;
      if (caller === null) {
        logAuthFailure("account_not_set_up", clientId === "" ? {} : { clientId });
        return { ok: false, response: Response.json(NOT_SET_UP, { status: 403 }) };
      }
      // Bookkeeping, not authorization: the request does not wait for it, and a failure only logs.
      if (clientId !== "") {
        identity.recordClient(clientId).catch(() => {
          logAuthFailure("client_record_failed", { clientId });
        });
      }
      const result: GateResult = {
        ok: true,
        caller: { orgId: caller.orgId, userId: caller.userId },
      };
      if (info.expiresAt !== undefined) result.expiresAt = info.expiresAt;
      return result;
    },
  };
}
