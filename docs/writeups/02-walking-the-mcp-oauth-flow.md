<!-- Write-up #2: the MCP OAuth flow walked by hand with curl, from the hub's 401 to an authenticated tool call.
     Every request and response is real output from the Phase 4 run (2026-12-06), with tokens, codes and ids redacted. -->

# Walking the MCP OAuth flow by hand

My hub stands between AI clients and production systems, so it lives in two token worlds. Toward GitHub, Vercel and Sentry it is an OAuth _client_ holding provider tokens. Toward Claude, Cursor and other AI clients it is an OAuth _resource server_: it never issues tokens, it only checks them. No token crosses from one world to the other.

Phase 4 built the second world. Before trusting Claude Code to do the dance for me, I walked it by hand with curl: six requests, from "who are you?" to a tool call that knows which org I belong to.

Everything here is spec revision **2026-07-28**, with Auth0 as the authorization server. Tokens, codes, PKCE verifiers and ids are redacted. Everything else is real output.

## The flow at a glance

1. Call `/mcp` with no token. The hub answers `401` and says where its metadata lives.
2. Read the hub's metadata. It names the authorization server.
3. Read the authorization server's metadata. It names the endpoints and what it supports.
4. Send the user to sign in, with PKCE. The browser comes back with a one-time `code`.
5. Trade the code for an access token.
6. Call `/mcp` again with the token.

The client needs to know exactly one URL up front: the hub's. Everything else it discovers.

## Step 1: the 401 is a signpost

```
POST /mcp            (no Authorization header)

HTTP/1.1 401 Unauthorized
www-authenticate: Bearer error="invalid_token", error_description="Missing Authorization header", scope="hub:read",
                  resource_metadata="http://localhost:4000/.well-known/oauth-protected-resource/mcp"
```

A plain `401` would leave the client stuck. The `resource_metadata` parameter (RFC 9728) turns it into directions. The `scope` tells the client what to ask for.

The hub also treats a header that isn't `Bearer <token>` as missing, so it gets this same `401` and never a `400`. A client that sends something odd still finds its way to sign-in.

## Step 2: the hub's metadata names who issues its tokens

```json
GET /.well-known/oauth-protected-resource/mcp

{
  "resource": "http://localhost:4000/mcp",
  "authorization_servers": ["https://dev-kfo0dninr5nbpx65.us.auth0.com/"],
  "scopes_supported": ["hub:read"],
  "bearer_methods_supported": ["header"]
}
```

`resource` is the hub's own identity: the exact value a token's audience must carry. The hub builds this document from its config, never from the request's `Host` header. If it echoed the Host, anyone who could make a client hit the hub under a different name could also choose which audience the client asks a token for.

## Step 3: the authorization server's metadata

```json
GET https://dev-kfo0dninr5nbpx65.us.auth0.com/.well-known/oauth-authorization-server   (selected fields)

{
  "issuer": "https://dev-kfo0dninr5nbpx65.us.auth0.com/",
  "authorization_endpoint": "https://dev-kfo0dninr5nbpx65.us.auth0.com/authorize",
  "token_endpoint": "https://dev-kfo0dninr5nbpx65.us.auth0.com/oauth/token",
  "jwks_uri": "https://dev-kfo0dninr5nbpx65.us.auth0.com/.well-known/jwks.json",
  "code_challenge_methods_supported": ["S256", "plain"],
  "client_id_metadata_document_supported": true,
  "registration_endpoint": null
}
```

Two lines matter most for MCP:

- `client_id_metadata_document_supported: true`. A client can use a URL as its `client_id`, and the server fetches the client's details from that URL. This is CIMD (Client ID Metadata Documents), the 2026-07-28 replacement for clients signing themselves up through Dynamic Client Registration.
- No `registration_endpoint`. Dynamic Client Registration is off on purpose.

## Step 4: sign in, with PKCE

```
GET https://dev-kfo0dninr5nbpx65.us.auth0.com/authorize?response_type=code
  &client_id=https://claude.ai/oauth/claude-code-client-metadata
  &redirect_uri=http://localhost:8976/callback
  &scope=hub:read
  &resource=http://localhost:4000/mcp
  &code_challenge=<S256 of the verifier>
  &code_challenge_method=S256
  &state=<random>
```

- **`client_id` is a URL.** That's CIMD: `https://claude.ai/oauth/claude-code-client-metadata` serves Claude Code's name, its redirect URIs and `token_endpoint_auth_method: "none"`. I borrowed Claude Code's ID because it's the client registered in my tenant (more on that below). A real client hosts its own document.
- **PKCE.** I made a random verifier, kept it, and sent only its SHA-256 (`code_challenge`). Whoever redeems the code later must show the verifier. A stolen code is useless without it.
- **`resource`** (RFC 8707) names the API the token is for. I sent no Auth0-specific `audience`.
- **`state`** is random. When the browser comes back, I check it matches, so I know the answer belongs to my request.

I signed in, accepted the consent screen ("Claude Code is requesting access … Read: hub"), and the browser landed on:

```
http://localhost:8976/callback?code=<redacted>&state=<same random>&iss=https://dev-kfo0dninr5nbpx65.us.auth0.com/
```

Nothing listens on port 8976, so the browser showed "Unable to connect". The code was in the address bar anyway, and that's all I needed.

## Step 5: trade the code for a token

```
POST https://dev-kfo0dninr5nbpx65.us.auth0.com/oauth/token
content-type: application/x-www-form-urlencoded

grant_type=authorization_code&client_id=https://claude.ai/oauth/claude-code-client-metadata
  &code=<redacted>&redirect_uri=http://localhost:8976/callback&code_verifier=<redacted>
```

There's no client secret: Claude Code is a public client, and PKCE proves the caller is the one who started the flow. The answer had `access_token`, `token_type`, `expires_in` and `scope`. The token is a JWT:

```json
{
  "header": { "alg": "RS256", "typ": "JWT" },
  "payload": {
    "iss": "https://dev-kfo0dninr5nbpx65.us.auth0.com/",
    "aud": "http://localhost:4000/mcp",
    "azp": "https://claude.ai/oauth/claude-code-client-metadata",
    "scope": "hub:read",
    "permissions": ["hub:read"],
    "sub": "<auth0 user id>",
    "exp - iat": "86400 s"
  }
}
```

On every request, the hub checks:

- **Signature:** RS256 only, against Auth0's published keys. `alg: none` and an HS256 token signed with the public key are both refused, and tests pin both.
- **`iss`:** exactly the configured issuer.
- **`aud`:** exactly the hub's resource URL. This is the check that matters most. A token Auth0 issued for some other API is a perfectly valid token, just not for the hub.
- **`exp` and `sub`:** both must be present.
- **`hub:read`:** read from `permissions`. Without it the hub answers `403 insufficient_scope`.

Then the hub maps `sub` to a user and that user's org in its own database. The org never comes from the client: not from tool arguments, not from a header.

## Step 6: the authenticated call

```
POST http://localhost:4000/mcp
authorization: Bearer <redacted>
content-type: application/json
accept: application/json, text/event-stream
mcp-protocol-version: 2026-07-28
mcp-method: tools/call
mcp-name: hub_whoami

{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"hub_whoami","arguments":{},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}
```

```
HTTP/1.1 200 OK
content-type: application/json

{"result":{"content":[{"type":"text","text":"Connected as user <uuid> in org <uuid>.\nThe full result is in structuredContent."}],"structuredContent":{"orgId":"<uuid>","userId":"<uuid>"},"resultType":"complete","_meta":{"io.modelcontextprotocol/serverInfo":{"name":"devops-mcp-hub","version":"0.0.0"}}},"jsonrpc":"2.0","id":3}
```

The org in the answer is my dev org, found from the token's `sub` alone.

## Where it broke first: "Unknown client"

The first time Claude Code tried this, Auth0 showed "Oops, something went wrong" on the authorize page. The hub's part had worked: Claude Code had found Auth0 from the `401` alone. The real error was hidden under "See details" on Auth0's page:

```
invalid_request : Unknown client: https://claude.ai/oauth/claude-code-client-metadata
```

Auth0 has two separate CIMD switches. The first only adds `client_id_metadata_document_supported: true` to the metadata. The second, "CIMD with Dynamic Registration", is what lets an unknown CIMD client in at `/authorize`. I had the first on and the second off, so Auth0 advertised CIMD and then refused every client it hadn't seen before.

I fixed it by registering Claude Code by hand (Applications → Create Application → Import from URL), granting it `hub:read` for user-delegated access only, and promoting my login connection to the domain level so third-party apps can use it. I left dynamic registration off on purpose. With it on, any site that hosts a metadata document could ask my users for `hub:read`. For now the hub allows only the clients I've imported, and each new client takes one import.

## Things that surprised me

- **`resource` alone was enough.** Auth0 historically wants its own `audience` parameter. With the "Resource Parameter Compatibility Profile" on, the standard RFC 8707 `resource` produced a token with the right `aud`, so a spec-following client needs nothing Auth0-specific.
- **2026-07-28 wants headers that match the body.** My first authenticated call got `400`: the body said `tools/call` but there was no `Mcp-Method` header. The headers must agree with the body, so a proxy can route a request without parsing its JSON.
- **An unknown user gets `403`, not `401`.** A valid token for someone the hub doesn't know is not an authentication failure. A `401` would send the client back to sign-in, which would succeed and land on the same `401`, forever.
- **An Auth0 outage is a `500`, not a `401`.** If the hub can't fetch the signing keys, the token isn't bad: the hub just can't check it. Answering `401` would send every user back to sign-in during an outage.
- **Machine tokens pass the token checks.** A client-credentials token for the hub's API has the right signature, issuer and audience. What refuses it is the identity lookup: its `sub` is `<client>@clients`, and no user has that subject.
- **A listen stream must not outlive its token.** The hub checks a request once, but a `subscriptions/listen` stream can stay open for hours. It now closes at the token's `exp`. A review then found that Node can't hold a timer longer than about 24.8 days, and Auth0 allows 30-day tokens: unclamped, the timer would have fired after 1 ms. The delay is now capped.
- **Every request goes to the database.** The `sub` → org lookup runs on each request, and my laptop is about 250 ms from the database. Claude Code sends several requests at once when it reconnects, and some of them each paid about 3 s to open a new connection, so its 5-second "version negotiation probe" sometimes timed out. That's a follow-up, not a bug in the OAuth code.

## Proof

- The six requests above, run on 2026-12-06 against the hub at commit `ffa79b8`.
- **Gate B:** Claude Code v2.1.337 found Auth0 from the hub's `401`, signed in, called `hub_whoami` (my dev org), and listed the pull requests of a connected repository through `github_list_pull_requests`. For a repository that isn't connected it got `repo_not_allowed`, so the tenant check holds too.
- After the run, the server log held no JWT-shaped string and no `Bearer` value.

## What's next

Walking the flow by hand made the abstractions concrete. "Audience" is a string compare that stops a confused deputy, and "PKCE" is a hash that makes a stolen code worthless. Next, the hub needs real sign-up: today I link my Auth0 user to an org with one line of SQL. That comes with the dashboard login in Phase 7, before anything is deployed.

Code: `apps/server/src/mcp/oauth.ts` (token checks and metadata) and `apps/server/src/mcp/auth.ts` (the `/mcp` gate).
