<!-- Decision record: how the hub reads Sentry projects, issues and an issue's latest event, and how personal data is kept out of them.
     Drafted in Phase 6 task 1 (Context, Checks) from the Sentry docs; finished in task 8 with the by-hand run. -->

# ADR 0009: Sentry adapter and PII scrubbing

- **Status:** Accepted (2026-12-10, after the by-hand run recorded in the plan's Results)
- **Date:** 2026-12-10
- **Issue:** #6 (Phase 6: Sentry adapter, issues by release and PII-scrubbed stack traces)

## Context

Phase 6 adds read-only Sentry tools: connected projects, issues filtered by environment, release and first-seen time, and one issue's latest event with its stack trace (plan: `docs/superpowers/plans/2026-12-10-phase-6-sentry-adapter.md`). Sentry events carry personal data of the customer's own users (threat-model row 9) and text those users wrote (row 2), so the hub drops every field it does not need and scrubs what it keeps.

The release is the join key to Vercel and GitHub: the hub assumes the Sentry release is the git commit SHA. A per-project mapping rule waits for the #7 dashboard. Self-hosted Sentry waits for the private-IP guard in #10; only Sentry's US and EU regions are accepted.

## Checks (2026-12-10)

**Source: the official Sentry docs (`https://docs.sentry.io/api/…` and `https://docs.sentry.io/concepts/search/…`, read 2026-12-10), not a live account.** The optional user `curl` (plan task 1, step 2) was skipped. Items the docs leave open were marked **unconfirmed**; the task 8 by-hand run (plan, Results) confirmed `firstRelease:"<release>"`, `firstSeen:-<N>h`, `statsPeriod=90d`, the US host and the latest-event shape.

### Hosts and auth

- Region hosts, from the API overview: "US region is hosted on `us.sentry.io`" and "DE region is hosted on `de.sentry.io`". The data-storage page asks API clients to use the region's own domain, so the hub calls `https://us.sentry.io` or `https://de.sentry.io`, never a shared host.
- Every call sends `Authorization: Bearer <token>`.
- Internal integration tokens are a plain `[a-f0-9]{64}` string with no prefix (token-formats page). Personal tokens are `sntryu_…` and organization tokens `sntrys_…`.
- Read scopes (permissions page): `org:read`, `project:read`, `event:read`. The hub calls no release endpoint (the release filter is an issue search term, and `firstRelease` comes inside the issue), so it needs no release scope; the internal-integration form offers only No Access or Admin for Release.
- The docs do not say that any endpoint reports a token's scopes, so the hub cannot refuse a token with write scopes. The README tells the user which scopes to grant, and the hub only ever sends `GET`.

### Endpoints

**`GET /api/0/projects/{org}/{project}/`**: fields used `id` (a string, e.g. `"4505278496"`), `slug`, `name`. Needs `project:read`.

**`GET /api/0/organizations/{org}/issues/`**: parameters used `project` (id), `environment`, `query`, `limit` (the maximum is 100), `cursor`, `statsPeriod`.

- "A default query of `is:unresolved` is applied. To return all results, use an empty query value." The hub always sends `query`, so resolved issues first seen in a release are included; each row carries its `status`.
- The default `statsPeriod` is not documented. The hub sends `statsPeriod=90d` so the window doesn't depend on a server default. **Unconfirmed:** whether `statsPeriod` limits which issues are listed or only their stats.
- Fields used per row: `id` (string), `shortId`, `title`, `culprit`, `level`, `status`, `project.id` (string), `firstSeen`, `lastSeen`, `count` (a **string**, e.g. `"150"`), `userCount` (a number). `firstRelease` is not part of a list row.

**Pagination:** the `Link` header, e.g. `<…&cursor=0:100:0>; rel="next"; results="true"; cursor="0:100:0"`. A cursor is three colon-separated values (`<id>:<offset>:<is_prev>`). Paging stops when `rel="next"` has `results="false"`.

**Search syntax** (searchable-properties page):

- `firstRelease`: "Returns issues first seen within the given release." The key is listed as `firstRelease`, but its example uses `first-release:latest`. The hub sends `firstRelease:"<release>"`. **Unconfirmed** on a live account.
- `firstSeen`: "Syntax is the same as `age`". Only relative values are documented (`age:-24h` = within the last 24 hours). So the filter is "first seen within the last N hours", sent as `firstSeen:-<N>h`, not an absolute date.

**`GET /api/0/organizations/{org}/issues/{issue_id}/`**: same fields as a list row, plus `firstRelease` (an object; the hub reads `firstRelease.version`, or null).

**`GET /api/0/organizations/{org}/issues/{issue_id}/events/latest/`**: the issue-event endpoint takes `latest` as its event id. Fields used:

- `id`, `dateCreated`, `platform`, `message`
- `release`: an **object**; the hub reads `release.version` (or null)
- environment is not a top-level field; it is the `environment` tag
- `tags[]`: `{ key, value }`
- `entries[]` of `type: "exception"`: `data.values[]` with `type`, `value`, `stacktrace.frames[]`
- frame fields `filename`, `function`, `module`, `lineNo`, `colNo` (camelCase), `inApp`, `context` (an array of `[lineNo, text]`)

The reply also carries `user` (with `email`, `ip_address`), `contexts`, frame `vars`, and `request` and `breadcrumbs` entries. The adapter's schemas have no field for any of these.

- Frame order is not stated on the API page. Sentry's event-payload docs order frames oldest call first, so the crash frame is last. The hub keeps the last 50.
- What the endpoint answers for an issue with no stored event is not documented. The hub reads a `404` from this endpoint as "no event" (the issue itself was already found).

**Rate limits:** every reply has `X-Sentry-Rate-Limit-Limit`, `-Remaining` and `-Reset` (epoch seconds). The page does not name a status code or `Retry-After`. The hub maps `429` to `rate_limited`, and its retry time comes from `Retry-After` if present, otherwise from `X-Sentry-Rate-Limit-Reset`.

## Decision

1. **Three tools and one resource.** `sentry_list_projects` (hub database only), `sentry_list_issues` (filters: project slug or id, environment, release, first seen within N hours, up to 25 per page with an opaque cursor) and `sentry_get_issue` (the issue plus its latest event), and the resource `sentry://issues/{id}` with the same detail as the tool.
2. **Region in the existing column.** `Integration.externalAccountId` holds `"<region>:<org>"` (for example `de:acme`), parsed by one core function; the region set is closed (`us`, `de`) and maps to fixed hosts. No migration. A dedicated column is the alternative if a later phase needs one.
3. **Allowlist = `ProjectConnection` rows**, keyed by the Sentry numeric project id (stable across renames). `Project.name` holds the Sentry slug and the hub slug is `sentry-<id>`. The connect flow reads every named project with the token before saving anything.
4. **Drop first, then scrub.** The adapter's zod schemas keep only the fields listed under Checks; everything else (`user`, `request`, `contexts`, `breadcrumbs`, frame `vars`) never leaves `packages/integrations`. Core then runs `scrubText` (the existing secret redactor, then the new `redactPii`: emails, IPv4, IPv6 with at least three groups, cookie and authorization header values, in the forms events carry: `Cookie: v`, JSON, Python and Ruby dict forms, `cookie=v` and Sentry's `["Cookie", "v"]` pairs) over every kept string, whole, before it is cut to a length (cutting first could split an email or address and leave a fragment no pattern matches), drops tags whose key names a person or a host (`user`, `ip`, `url`, `server_name` and similar), and cuts each field to a length. A scrubber failure replaces the text with `[REDACTED:unprocessable]`.
5. **Bounded events.** At most 5 exceptions, the innermost 50 frames of each, code context (2 lines either side) for in-app frames only, 30 tags; values and messages are cut to 2000 characters, titles to 500, other short fields to 300.
6. **Untrusted content.** Every string an end user or their code could control is returned only under `untrusted_content`; `level`, `status` and `platform` are passed as trusted fields only when they are a short lowercase word. Summaries quote none of the untrusted text.
7. **Shared connect plumbing.** Reconnecting renames a connected project when the provider's name for it changed (the allowlist is keyed by the stable id). The provider-neutral part of saving a connection moved to `saveProviderConnection` in `packages/db` (used by Vercel and Sentry), and the dev connect routes share `apps/server/src/dev-connect.ts`.
8. **No scope check.** The docs name no endpoint that reports a token's scopes, so `Integration.scopes` is stored as `[]` and the README tells the user which read scopes to grant.

## Consequences

- A model can go from a Sentry release (a commit SHA) to the commit on GitHub and the deployment on Vercel, which is what #8 needs.
- Personal data of the customer's users is mostly kept out of the model's context, but not entirely: a name, a phone number, a postal address or an id inside an exception message is not recognised. The scrubber targets patterns, not meaning.
- Code that merely names a header (`const authorization: string = …`, a minified `{cookie:e.c,…}`) loses the rest of that line to `[REDACTED:authorization]` or `[REDACTED:cookie]`. Accepted: a context line is easier to read without it than a session cookie is to take back.
- IPv4 redaction also hides four-part version strings such as `1.0.0.0`. That over-redaction is accepted: a missed address leaks personal data, an extra redaction only hides a version. IPv6 with fewer than three groups (`::1`, `fe80::1`) is left alone to avoid eating `a::b` in code.
- A token with write scopes is accepted. The hub only sends `GET`, so the extra scopes are unused, but a leak of the sealed token would expose them.
- The release is assumed to be the commit SHA. Teams that name releases otherwise get no matches until the #7 per-project mapping exists.
- Self-hosted Sentry is not supported until #10 adds the private-address guard (threat-model row 6).
- If Sentry ever answers with a next-page cursor in a format the hub does not read, `sentry_list_issues` fails with `upstream` and a hint to narrow the filters, rather than returning a page that looks complete. The first page is lost in that case; a silent partial list is worse for a model deciding what changed in a release.
- Reconnecting renames a connected project when its name changed on the provider; the `integration.connect` audit entry counts renames (`renamed`) but holds no names.
- The Sentry and Vercel adapters share `packages/integrations/src/http-common.ts` (send with timeout and abort, status mapping, JSON parsing); each keeps its own error type and rate-limit rule.
