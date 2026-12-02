<!-- Decision record: the hub serves MCP statelessly (a fresh server per request) and what still lives in memory per process.
     Read it before running more than one server instance: the in-memory pieces listed here are the blockers. -->

# ADR 0004: Stateless serving

- **Status:** Accepted
- **Date:** 2026-12-02
- **Issue:** #3 (Phase 3: GitHub read tools over Streamable HTTP, task 11)

## Context

MCP spec revision 2026-07-28 has no `initialize` handshake and no session id (ADR 0001). Every request carries what the server needs, so a server can answer each one without remembering the last. The hub serves several orgs from one process, and the org must never leak between requests.

Some features still need state in the process: rate limits, change notices for open `subscriptions/listen` streams, and the single-use `state` of the GitHub install link. This ADR records where the hub keeps none and where it does.

## Decision

- **A fresh MCP server per request.** `createMcpHandler(factory, { legacy: "reject" })` calls the factory for every request (`apps/server/src/mcp/http.ts`). The factory builds the server from the definitions checked once at startup, plus that request's caller and the providers that caller's org can see.
- **The caller is resolved on every request.** The authenticator runs per request and the org and user come only from it. A request that reaches the factory without a caller throws, so it fails closed. There is no session id and nothing is trusted from an earlier request.
- **Any instance can serve any request.** Nothing about a client is kept between requests, apart from the in-memory pieces below.
- **`--stdio` is the exception by design.** The SDK keeps one server for the whole connection, so the visible providers are looked up once when it opens and the tool list is fixed per connection. It serves only the dev caller (`apps/server/src/mcp/stdio.ts`).

### What is still in memory, per process

| Piece                                         | Where                                          | What breaks with several instances                                                                                      |
| --------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Rate limiter (fixed window, per tool per org) | `packages/core` (`createRateLimiter`)          | Each instance counts on its own, so the real limit is the limit times the number of instances                           |
| Org event bus behind `subscriptions/listen`   | `apps/server/src/mcp/org-bus.ts`               | A provider connected through instance A is not announced to a stream open on instance B                                 |
| Used install-state nonces                     | `apps/server/src/github/state.ts`              | A state used on one instance can be used again on another, or after a restart (the state also expires after 10 minutes) |
| GitHub installation-token cache               | `packages/integrations/src/github/app-auth.ts` | Only a cost: each instance mints its own 1-hour token                                                                   |

## Consequences

- Scaling out needs a shared store behind those interfaces first: a shared counter for the rate limiter, shared pub/sub behind `OrgEventBus`, and shared used-state storage. Until then the hub runs as one process. The Phase 12 two-replica demo must replace the first three before it can claim stateless scaling.
- The install routes are dev-only, so the nonce gap is accepted for now (threat-model rows 5 and 12). #4 reviews it when those routes serve real tenants.
- A client that opens a `subscriptions/listen` stream holds a connection to one instance. Losing that instance ends the stream, and the client has to reconnect.
- Tests can drive the server in-process with the SDK client, because each request stands alone.
- Revisit this ADR when a shared store is added or the spec changes how streams are resumed.
