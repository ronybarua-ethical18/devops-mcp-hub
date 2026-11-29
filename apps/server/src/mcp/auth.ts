// Who is calling /mcp: an authenticator turns a request into the caller's org and user, or null to refuse it.
// Phase 3 has only the dev stub (fixed caller from env); issue #4 replaces it with the OAuth token verifier.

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
