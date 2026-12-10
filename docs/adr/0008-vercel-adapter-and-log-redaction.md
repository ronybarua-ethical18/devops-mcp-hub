<!-- Decision record: how the hub reads Vercel projects, deployments and build logs, and how a tool call learns of progress and cancellation.
     Drafted in Phase 5 task 1 (Context, Checks) from the Vercel docs and an SDK spike; finished in task 8 with the by-hand run. -->

# ADR 0008: Vercel adapter and build-log redaction

- **Status:** Accepted
- **Date:** 2026-12-07
- **Issue:** #5 (Phase 5: Vercel adapter, deployments and redacted build logs)

## Context

Phase 5 adds read-only Vercel tools: projects, deployments and a bounded excerpt of a deployment's build log (plan: `docs/superpowers/plans/2026-12-07-phase-5-vercel-adapter.md`). Build logs are long, slow to fetch and can contain secrets, so the log tool reports progress, stops fetching when the client cancels, and redacts secrets before anything leaves the hub.

Two things had to be checked before any code depends on them: the Vercel REST shapes the adapter reads, and how `@modelcontextprotocol/server` 2.4.0 hands a tool call its progress token and abort signal when the hub serves `/mcp` statelessly (ADR 0004) and over `--stdio`.

## Checks (2026-12-07)

No secret values are recorded here.

### Vercel REST shapes

**Source: the official REST API reference (`https://vercel.com/docs/rest-api`, pages dated 2026-12-07), not a live account.** The optional user `curl` against a real deployment (plan task 1, step 2) was skipped. Every shape below was unconfirmed against real responses until the task 8 by-hand run, which confirmed them (see By-hand run).

All endpoints take `Authorization: Bearer <token>` and the optional `teamId` (or `slug`) query parameter to act for a team.

**`GET /v9/projects/{idOrName}`**: path parameter is the project id or name. Fields used, both `string` and required: `id` and `name` (the reference also lists `accountId`, which the adapter does not read).

**`GET /v6/deployments`** (see the note on versions below). _The code calls `/v7/deployments`; see the version note at the end of this section and the Adapter decision._ Query parameters used: `projectId` (id or name), `limit` (number), `until` (JavaScript ms timestamp; "created before"), `teamId`. Others offered: `since`, `from`/`to`, `target`, `state`, `branch`, `sha`, `app`, `users`. Response `{ deployments: [...], pagination }`, both required.

| Field                                                                      | Type / notes                                                                                                         |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `uid`                                                                      | string, required. The deployment id (`id` carries the same value in v7)                                              |
| `name`                                                                     | string, required                                                                                                     |
| `projectId`                                                                | string, required                                                                                                     |
| `state`                                                                    | optional; `BLOCKED` `BUILDING` `CANCELED` `DELETED` `ERROR` `INITIALIZING` `QUEUED` `READY`                          |
| `readyState`                                                               | required; same enum. Prefer `readyState`, fall back to `state`                                                       |
| `target`                                                                   | `"production"`, `"staging"` or `null` (null = preview), optional                                                     |
| `created`                                                                  | number (ms), required                                                                                                |
| `ready`                                                                    | number (ms), optional                                                                                                |
| `url`                                                                      | string, required; hostname without scheme; may be `null` while the upload is incomplete                              |
| `meta.githubCommitSha`, `meta.githubCommitMessage`, `meta.githubCommitRef` | `meta` is an object of strings, optional; the three keys are absent on non-GitHub deployments                        |
| `creator.username`                                                         | `creator` is required with required `uid`; `username` is optional (not set for app, integration or system creators)  |
| `pagination.next`                                                          | number (ms) or `null`; send it back as `until` for the next (older) page. `pagination.count` and `prev` also present |

**`GET /v13/deployments/{idOrUrl}`**: path parameter is the deployment id or hostname; `withGitRepoInfo`, `teamId` optional. The full (owner) view carries the same facts under **different names** from the list:

| List (v6) field                                                    | v13 field                                                                                  |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `uid`                                                              | `id` (required)                                                                            |
| `state` / `readyState`                                             | `readyState` (required) and `status` (required; same values without `DELETED`); no `state` |
| `created`                                                          | `createdAt` (number, ms, required); no `created`                                           |
| `ready`                                                            | `ready` (number, optional)                                                                 |
| `name`, `projectId`, `url`, `target`, `meta.*`, `creator.username` | same names                                                                                 |
| (none)                                                             | `errorMessage` (string or `null`, optional), also `errorCode` (string, optional)           |

The 200 response is a union: a reduced public view (`id`, `readyState`, `aliasAssigned`, `duration` required) is returned when the caller is not the owner. The adapter must treat everything beyond `id` and `readyState` as optional.

**`GET /v3/deployments/{idOrUrl}/events`**: the build log. Query parameters: `limit` (number; `-1` = all), `since` and `until` ("timestamp"; the docs give no unit, ms assumed like `created`), `direction` (`forward` default, or `backward`), `follow` (`0`/`1`; `1` streams live events as `application/stream+json`, so the adapter never sets it), `name` (build id), `builds`, `delimiter`, `statusCode`, `teamId`. With `follow` unset the 200 body is a **JSON array** of events. Each event is one of:

- `{ type, created, payload: { text?, date, deploymentId, id, serial, created?, info?, statusCode?, requestId? } }`, or
- a flat form `{ type, created, date, deploymentId, id, serial, info, text?, level? }` (`level`: `error` or `warning`), or
- `{ type: "alias-assigned", date, deploymentId, alias, aliasError, aliasWarning }` (no text).

`type` is one of `command` `delimiter` `deployment-state` `edge-function-invocation` `exit` `fatal` `metric` `middleware` `middleware-invocation` `report` `stderr` `stdout`. The adapter reads `type`, `created`, and the line from `payload.text`, falling back to a top-level `text`; events without text are skipped. There is no cursor: to page forward, ask again with `since` = the last event's `created` (and drop events already seen, since the bound may be inclusive) until a page has fewer than `limit` events.

**Version note.** The reference now documents `GET /v7/deployments`, not `/v6`. The plan names `/v6`; v7's documented response has every field above (it adds `id` = `uid`). The adapter therefore calls `/v7` (see Decision); whether its real replies match these fields is confirmed by the task 8 run.

### Progress token and abort signal (SDK 2.4.0)

Checked by `apps/server/test/cancel-spike.test.ts` (temporary, deleted in task 7). It adds a test tool to every server the real `createHubServer` builds (a `vi.mock` wrapper; no production change), drives it through the hub's Fastify app on `/mcp` with dev auth and a real SDK client pinned to `2026-07-28`, and through `serveHubStdio` over an in-memory pair. The tool records `ctx.mcpReq`, sends one progress notification and waits on `ctx.mcpReq.signal`.

| Check                                                  | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| (a) where `progressToken` arrives                      | `ctx.mcpReq._meta.progressToken` (the SDK client sets it to its own numeric request id when `onprogress` is passed). `ctx.mcpReq.envelope` does not carry it. Same on HTTP and stdio                                                                                                                                                                                                                                                                                     |
| (b) HTTP: `notifications/cancelled` on a separate POST | **Does not abort.** The POST is answered `202`, but stateless serving builds a fresh server instance for it, which has no such request in flight (`createMcpHandler` → `invoke` per message). The waiting call is untouched                                                                                                                                                                                                                                              |
| (c) HTTP: client closes the call's response stream     | **Aborts** (about 1 ms, measured once in a temporary instrumented run; the test asserts only that it aborts within 2 s). The request's `Request.signal` (Node, via `@hono/node-server`) aborts, `PerRequestHTTPServerTransport` closes, and the server aborts every in-flight handler's controller. The SDK client does exactly this on `callTool(..., { signal })` abort for a 2026 HTTP connection (`hasPerRequestStream`), and sends **no** `notifications/cancelled` |
| (d) stdio                                              | **Aborts.** Over stdio the client's abort sends `notifications/cancelled` with the call's `requestId`; the connection keeps one server instance, whose protocol layer aborts that handler's signal. Progress token as in (a)                                                                                                                                                                                                                                             |

So over HTTP cancellation works through (c), not (b), and stdio works. **This holds for the SDK client only.** The real consumer is Claude's connector: if it cancels over HTTP by sending `notifications/cancelled` (check b) instead of closing the stream, nothing aborts; and a reverse proxy in front of the hub may not pass a stream close on to it. Whether "cancel stops the fetch" needs no org-bus relay must be confirmed against Claude in the task 8 by-hand run before the design is final; if Claude sends `notifications/cancelled`, the relay (keyed by request id) comes back to the user.

## Findings for later tasks

- **Progress token:** read it from `ctx.mcpReq._meta?.progressToken` (`string | number`, absent when the client asked for no progress). Not from `ctx.mcpReq.envelope`.
- **What aborts `ctx.mcpReq.signal`:** over HTTP, the client closing (aborting) the tool call's own response stream; a `notifications/cancelled` POST does nothing under stateless serving. Over stdio, the client's `notifications/cancelled` with the call's `requestId`. With the SDK client both come from `client.callTool(params, { signal })` and `controller.abort()`; task 7's done-when test uses that. Other clients (Claude) are unconfirmed; see above.
- **Sending progress:** `await ctx.mcpReq.notify({ method: "notifications/progress", params: { progressToken, progress, total?, message? } })`, with the token exactly as received. It goes out on the call's own SSE response (HTTP) or the connection (stdio) and reaches the client's `onprogress` as `{ progress, total, message }`. Send it only when a token is present.
- **The hub's registry drops `ctx` today** (`createHubServer` calls `runTool(tool, input, ...)` without the SDK's second argument). Task 6 must pass the SDK `ServerContext` into the `CallContext` it builds.

## By-hand run (2026-12-10)

Against a real Vercel personal account (one project, three production deployments, all `READY`) and Claude Code over HTTP with Auth0 sign-in, using the hub on this branch.

- **Connect:** `POST /vercel/connect` checked the project with Vercel and saved it (`{"projects":1,"added":1,"removed":0}`). The request log has method and path only; no token or `Authorization` header appears anywhere in the server log.
- **Reply shapes:** `/v9/projects`, `/v7/deployments`, `/v13/deployments/{id}` and `/v3/deployments/{id}/events` answered with the fields in Checks; every structured field (state, environment, dates, commit SHA) was filled. `vercel_list_projects`, `vercel_list_deployments`, `vercel_get_build_log` and both resources returned schema-valid output.
- **Build log:** 633 lines in one page (`truncated: false`), a 200-line tail, the `resource_link`, and 2 redactions (a build-cache id and a turbo run-summary file name). No error window, which is correct for a successful build whose only error-looking line was already in the tail. A scan of the full redacted log found no remaining secret; environment variable names appear, values do not. An unknown deployment id got the fixed `not_found` text.
- **Cancel:** pressing Esc in Claude Code during `vercel_get_build_log` closed the call's response stream. The hub's handler returned 499 within 0.9 s, the call's abort signal fired while it was still reading the deployment, and no build-log fetch followed. So Claude Code cancels the way Checks (c) relies on. Claude's web connector was not tested.
- **Over-redaction seen:** every deployment `url` came back as `[REDACTED:high_entropy].vercel.app`, because Vercel's generated hostnames look random. Fixed in this PR: a `url` that is one lower-case DNS label under `vercel.app` (the form Vercel generates) is kept as is; any other `url` is still cut and redacted (see Redaction).
- **Not Vercel-specific, seen on the way:** Claude Code gives the `server/discover` probe 5 s. Against a distant dev database (about 250 ms per query, about 2 s per new TLS connection, idle connections closed after 10 s by the pool default), the first probe after a quiet spell took 5.5 to 6 s (Auth0 gate, then the provider lookup), so Claude Code reported a timeout until the pool was warm. Fixed in this PR in `packages/db/src/client.ts`: idle connections are kept for 5 minutes with TCP keepalive, and the server opens one connection at startup (`warmUp`, not awaited, never throws). Measured with an SDK client in the same `auto` mode: the first connect went from 3.2 s to 0.35 s, and a connect after 30 s idle took 0.25 s.

## Decision

### Adapter (`packages/integrations/src/vercel`)

- **Endpoints actually used** (all `GET`, `Authorization: Bearer`, plus `teamId` when the integration has one): `/v9/projects/{idOrName}` (project), `/v7/deployments` (list; `projectId`, `limit` 1 to 100, optional `target`, `state`, `until`), `/v13/deployments/{id}` (one deployment) and `/v3/deployments/{id}/events` (build log). The Checks above named `/v6` for the list; the code uses `/v7`, the version the reference documents, and reads the same fields.
- **Normalisation.** The list and `/v13` name the same facts differently, so one schema accepts both and `toDeployment` maps them to one shape: id from `uid` or `id`; state from `readyState`, then `state`, then `status`; created from `created` or `createdAt`. A reply with no id or no state is an `upstream` error. Everything else is optional, because a non-owner gets a reduced view. Times become ISO strings; `target` stays `production`, `preview` or null; commit sha, message and branch come from `meta.githubCommit*`; the creator is `creator.username`. Anything beyond these fields is ignored, and raw Vercel bodies never leave the adapter.
- **Ids are checked before a URL is built** (`dpl_...`, `prj_...`, or a Vercel project name), so a model-supplied id cannot change the request path.
- **Build-log events.** Only `stdout`, `stderr` and `command` events with text count; each text is split into lines. The adapter pages forward oldest first, 1000 events a page, passing the last event's `created` as `since` and dropping repeats at that boundary (the bound may be inclusive).
- **Paging safety.** At most 50 pages and 5000 lines (the service's `MAX_FULL_LINES`), each line cut to 1000 characters as it is collected (`MAX_LOG_LINE_CHARS`), so a hostile log of huge lines cannot hold many megabytes. `readBuildLog` also returns each line's original length (`lineLengths`), so the service's `[truncated: N more characters]` marker counts N from what Vercel sent. A full page that moves nothing forward (no new event, or no timestamp) stops the loop with `truncated: true` instead of repeating forever, and so does hitting the page cap or the line cap with events left. A pre-aborted or aborted call stops with `cancelled`. `onPage` (progress) is a courtesy: if it throws, the read goes on.
- **Errors** are one `VercelError` kind with fixed text: 401 `unauthorized`, 403 `forbidden`, 404 `not_found`, 429 `rate_limited` (with `Retry-After` seconds when numeric), a 10 s timeout `timeout`, any other non-2xx status, a network failure or a failed JSON or schema check `upstream`, and the caller's abort `cancelled` (it wins when both the timeout and the abort fired). No token, URL or Vercel reply body is copied into an error. The body of a failed reply is cancelled, not left unread, so its connection is freed at once. The timeout covers the whole reply, so a body that stalls after the headers is a `timeout` too.

### Connect flow and allowlist

- **`POST /vercel/connect`** (`apps/server/src/vercel/routes.ts`) is dev-only. It is registered only when `DEV_AUTH` is configured, and it checks its own dev authenticator, never `/mcp`'s, so Auth0 on `/mcp` does not open it. Like the GitHub install routes it stays until the #7 dashboard replaces it.
- The body is a strict object: `token` (1 to 200 characters), optional `teamId` (`team_...`), and `projects` (1 to 50 ids or names). Bodies over 16 KiB, other content types and bad JSON get fixed text; the parser's own errors, Zod's issues and the body are never logged or sent, and request logs carry method and path only. Replies are `no-store`.
- `connectVercel` (core) reads every named project with the token first (`getProject`). Nothing is saved unless all resolve. The saved id and name come from Vercel, not from the input, and must match Vercel's `prj_` and name forms.
- **The allowlist is `ProjectConnection`.** `VercelConnectsRepo.save` runs one transaction: it upserts the `vercel` integration (`externalAccountId` = team id or null), replaces its credentials with the newly sealed token, creates a `Project` (slug `vercel-<project id lowercased>`, so it never collides with a GitHub `owner/repo` slug or a renamed project) and a `ProjectConnection` whose `externalRef` is the `prj_` id, deletes connections for projects no longer listed, and appends the `integration.connect` audit entry (counts and project ids, never the token). A failed audit insert rolls everything back. The reply is `{ projects, added, removed }`.
- **More than one Vercel integration per org** is allowed (for example two teams). Project calls (`listDeployments`) look up the project's connection and use that integration's token. A deployment id does not say which integration owns it, so deployment calls (`getDeployment`, `getBuildLog`, resource reads) try each active integration, oldest first. When a token reads the deployment, the project must be on the allowlist; if another integration owns that connection, the deployment is re-read and served only with the owner's own token. A missing deployment, one without a project and one of an unconnected project all answer the same `not_found`. There is at most one audited `credential.reveal` per integration actually used in a call; an already-cancelled call reveals nothing.

### Redaction (`packages/core/src/redact`)

`redactSecrets(text)` replaces secrets with `[REDACTED:<kind>]` in three passes:

1. **Known formats:** PEM private keys, GitHub, Sentry, AWS, Stripe, Slack and `sk-` API keys, JWTs, `Bearer` and `Basic` credentials, and the password in a URL.
2. **Secret-named assignments:** a name containing, in any case, `SECRET`, `TOKEN`, `PASSWORD`, `PASSWD`, `API_KEY`, `API-KEY`, `APIKEY`, `PRIVATE`, `CREDENTIAL`, `DATABASE_URL` or `_DSN`, or ending in `_KEY` or `-KEY` (`ENCRYPTION_KEY`, `master-key`; the `SECRET_NAME` pattern in `patterns.ts`), followed by `=` or `:`. A `--flag` with such a name is also followed by spaces alone (`--password hunter2`), unless the next word is another flag. A bare `key` is not a secret name: `cache key: ...` is ordinary build output. The value is unquoted (to whitespace), quoted, or escaped-quoted as in serialized JSON (`\"v\"`); this covers `FAKE_SECRET=...`, `"token": "..."` and escaped forms.
3. **High-entropy runs:** a run of `[A-Za-z0-9+_=-]` of at least 24 characters with a letter and a digit and at least 4.0 bits per character. A keep-list spares `dpl_`, `prj_` and `team_` ids, hex SHAs, UUIDs and subresource-integrity strings. Runs joined by `/` (standard base64 contains `/`) are first judged as one value, unless the joined value looks like a path: it follows a `.` (a domain, `example.com/api`), is followed by `.` and a letter (a file extension, `dist/server.js`), or has a segment that is a lower-case word of three or more characters (`src`, `node_modules`, `chunks`; letters, `_` and `-`). A leading `/`, a trailing `/` or a `//` is not a path signal, because base64 has them too; real absolute paths pass through a word segment. A joined value is redacted when it is at least 24 characters, has upper case, lower case and a digit, does not start with `dpl_`, `prj_`, `team_` or an SRI prefix, and its entropy reaches `log2(length) - 0.7` bits per character, capped at 4.5. Otherwise each run is judged alone as above; in a path, a file name with no upper case right before its extension (a content hash, `chunks/abc123....js`) is kept.

The scanners are hand-written index walks, linear in the input, because a backtracking regex throws on multi-megabyte lines. The function never throws: if a scan fails, the whole text becomes `[REDACTED:unprocessable]` (fail closed).

The service cuts each line (500 characters for the excerpt, 1000 for the resource), **joins the capped lines and redacts once**, then splits back into lines, so a multi-line secret such as a PEM key is caught. The error window and tail are chosen from the redacted lines. Provider-written text outside the log (URL, commit message, branch, creator, error message) is cut and redacted too, except a deployment `url` that is exactly one lower-case DNS label under `vercel.app` (`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$`): Vercel generates it, its hash part would otherwise be redacted as high entropy, and a lower-case DNS label is not a secret format. Everything outside the log sits under `untrusted_content` in every output; summaries never quote it.

### Tools and resources

Read-only: `vercel_list_projects` (the allowlist, hub database only), `vercel_list_deployments`, `vercel_get_build_log` (the last 200 lines, a window of 10 lines before to 40 after the first error line when it is not already in the tail, cut where the tail starts so no line is returned twice, and a `resource_link`), and the resources `vercel://deployments/{id}` and `vercel://deployments/{id}/build-log`. The tool call reports progress per fetched page when the client sent a token and passes the call's abort signal to every Vercel fetch.

### Cancellation

- **HTTP:** a client cancels by closing the call's response stream (verified with the SDK client in Checks (c)); a `notifications/cancelled` POST does nothing under stateless serving. `apps/server/test/vercel-cancel.test.ts` covers the SDK client. Claude Code over HTTP cancels this way (confirmed in the by-hand run); Claude's web connector was not tested.
- **stdio:** `notifications/cancelled` aborts the handler.
- A cancelled tool call returns the fixed `CANCELLED_TEXT`; a cancelled resource read returns JSON-RPC `-32603` with the same fixed text (JSON-RPC has no cancelled code; the cancelling client usually never reads it).
- Resource reads map Vercel failures to the codes of ADR 0006 (tool calls return an `isError` result with the same fixed text instead): `not_connected`, `forbidden` and `unauthorized` are `-32090`; `rate_limited` is `-32091`; `project_not_allowed` and `not_found` are the SDK's resource-not-found error.

## Consequences

- A tool call never sees a Vercel token. It is revealed (audited) inside the service for one call, passed to the adapter and dropped, and no error or log carries it.
- A build log reaches the model only after cutting and redaction, with a bounded size: at most 5000 lines, so a huge log cannot flood the model or the hub.
- **Known limitations of the redactor** (a heuristic, not a guarantee):
  - A line is cut at the cap before redaction (1000 characters in the adapter, then 500 or 1000 in the service), so a token that straddles the cut can leave an unredacted prefix: up to 23 characters for a single run (below the 24-character entropy minimum), or several runs of under 24 characters each for a `/`-joined value in a path-like span. A secret-named value is still redacted: it stops before the `[truncated: N more characters]` marker at the end of its line, so the marker survives whole.
  - Pure-hex secrets under a harmless name are kept: a hex string of 7 to 40 characters looks like a SHA digest, and the keep-list spares it; a longer one (64 characters, as from `openssl rand -hex 32`) never reaches the 4.0-bit entropy floor, because hex carries at most 4 bits per character. Under a secret name (including any `*_KEY`) the value is redacted by rule 2. Unnamed 64-hex strings stay, because `sha256:` image and file digests look the same.
  - A `/`-joined base64 secret is not judged as a whole when it passes one of the path checks the code keeps: one of its segments is an all-lower-case word of three or more characters, it comes right after a `.`, or it is followed by `.` and a letter (`<secret>.Done`). Its runs are then judged alone, so only runs of 24 or more characters are caught. In a fuzz of random 40-character base64 containing `/` (`got <s> here`), about 1% passed whole.
  - URL-encoded base64 (`%2F` for `/`) is split at `%`, so short pieces are not judged.
  - A shell-style tail after a closing quote (`TOKEN="abc"def`) is outside the quoted value; only the entropy pass can catch it.
  - It over-redacts: a long random-looking identifier (a hash with a letter and a digit, a build id) can become `[REDACTED:high_entropy]`, and any value after a secret-named key does too. That is deliberate: a missed secret costs more than a hidden hash.
  - Short or low-entropy secrets with no known prefix and no secret-looking name are not caught. Vercel tokens have no fixed prefix, so the log scrubber has no pattern for them (see the threat model's Logs section).
- A cancelled HTTP call may not stop the Vercel fetch if the client does not close the stream, or a proxy in front of the hub does not pass the close on. The fetch is still bounded by the 10 s timeout per request and the page and line caps.
- Each deployment call by id can cost one Vercel request per active integration before the owner is found. That is one in the usual case.
- The audit `traceId` written with `credential.reveal` is a fresh UUID per tool call or resource read (the service asks the context's `newTraceId` at the start of each call), so every reveal of one call shares it and two calls never do, over HTTP and over stdio, where one context serves the whole session. It is not yet joined to the log `trace_id`; Phase 9 threads one trace through logs, tool calls and audit. The connect route uses the request id.
- **Deviation: `vercel_list_projects` returns the project `name` outside `untrusted_content`.** The name is provider-written, but it is checked against `^(?!\.{1,2}$)[a-z0-9._-]{1,100}$` at connect time before it is saved, so it cannot carry instructions or markup. The project id (`prj_...`) is likewise checked. This is deliberate.
- The dev-only connect route is replaced by the #7 dashboard. Until then, anyone who can run the dev server with `DEV_AUTH` set can connect a token for the dev org (threat model row 13).
- `apps/server/src/redact.ts` (hub log scrubbing) and `packages/core/src/redact` overlap on token patterns; merging them is a follow-up.
