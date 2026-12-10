<!-- Decision record: the hub's own JSON-RPC error codes for resource reads (-32090 admin action, -32091 rate limited).
     Clients branch on these codes, so changing them later is a breaking change; this records why they were picked. -->

# ADR 0006: Hub JSON-RPC error codes for resource reads

- **Status:** Accepted
- **Date:** 2026-11-29
- **Issue:** #27 (registry follow-ups, before Phase 3 task 7)

## Context

A failed resource read reaches the client as a JSON-RPC error, and clients act on its `code`. Tool calls are different: they return an `isError` result whose text the model reads, so this ADR does not apply to them.

Before #27, `toResourceError` mapped every failure except `invalid_input` (-32602) and not-found (the SDK's `ResourceNotFoundError`) to -32603, `InternalError`. Two of those cases are not server faults:

- **An admin must act:** GitHub is not connected, the App install is not finished, or the App lost access (`not_connected`, `no_installation`, `forbidden`, `unauthorized`). Retrying will not help.
- **Rate limited:** the hub's per-tool, per-org limit, or GitHub's own. Retrying after a wait will help.

Sending -32603 for these tells the client "the server broke", so it can neither show "ask an admin" nor back off for the right time.

JSON-RPC 2.0 sets aside -32000 to -32099 for implementation-defined server errors. The MCP SDK already uses -32002, -32020 to -32022 and -32042 from that range.

## Decision

Add `HUB_ERROR_CODES` in `packages/mcp/src/errors.ts`:

| Code   | Name                  | Used for                                                        | `data`                             |
| ------ | --------------------- | --------------------------------------------------------------- | ---------------------------------- |
| -32090 | `adminActionRequired` | `not_connected`, `no_installation`, `forbidden`, `unauthorized` | none                               |
| -32091 | `rateLimited`         | The hub's per-tool, per-org limit, or GitHub's `rate_limited`   | `{ retryAfterSeconds }` when known |

- **Vercel (added in Phase 5, ADR 0008):** the same table covers the Vercel kinds. `not_connected`, `forbidden` and `unauthorized` (Vercel refused the hub's token) are -32090; `rate_limited` is -32091 with `retryAfterSeconds` when Vercel sent `Retry-After`; `project_not_allowed` and `not_found` are the SDK's resource-not-found error, so a project or deployment of another org looks like a missing one; `invalid_input` is -32602; `timeout` and `upstream` are -32603.
- **`cancelled`** (a call or read the client cancelled) is -32603 with a fixed text, for GitHub and Vercel alike: JSON-RPC has no cancelled code, and the client that cancelled usually never reads the reply. No new code was added.
- `timeout`, `upstream` and unknown errors stay -32603.
- `invalid_input` stays -32602, and not-found and `repo_not_allowed` stay the SDK's not-found error, so another org's repo still looks the same as a missing one (threat 5).
- The `message` stays the hub's fixed text and hint. The code changes; the text does not.
- -32090 and -32091 sit clear of the SDK's codes, leaving room above and below for future hub codes.

## Consequences

- Clients can tell "ask an admin" and "wait N seconds" apart from a real server fault.
- These two numbers are now part of the hub's wire contract. Renumbering or reusing them is a breaking change for connected clients and needs a new ADR.
- A new hub code must be added to `HUB_ERROR_CODES`, checked against the SDK's codes on every SDK upgrade, and recorded here.
- If a future MCP spec revision defines standard codes for these cases, switch to them in a new ADR and keep the old codes for one release.
