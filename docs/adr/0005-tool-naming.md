<!-- Decision record: how the hub names tools and resources (snake_case with a provider prefix) and why a rename is a breaking change.
     The rule is enforced at startup; the tools/list snapshot test catches any change a client would see. -->

# ADR 0005: Tool naming (snake_case with a provider prefix)

- **Status:** Accepted
- **Date:** 2026-12-02
- **Issue:** #3 (Phase 3: GitHub read tools over Streamable HTTP, task 11)

## Context

The model picks a tool from its name and description, and many tools will share one hub (GitHub, Vercel, Sentry, Postgres). Without a convention, names drift (`getDeploys`, `list-issues`, `ListRepos`), two providers can both define `list_issues`, and a client that lists tools can't tell which system a call will touch.

Names are also part of the contract with connected clients. They appear in allowlists, prompts and saved workflows, so changing one breaks them.

## Decision

- **Format:** snake_case, a provider prefix, then a verb phrase: `github_list_pull_requests`. The pattern is `^(hub|github|vercel|sentry|postgres)_[a-z][a-z0-9]*(_[a-z0-9]+)*$` (`TOOL_NAME_PATTERN` in `packages/mcp/src/registry.ts`), at most 64 characters.
- **Fixed prefix list:** `hub` for tools about the hub itself (`hub_whoami`), and one prefix per provider. A new provider adds its prefix here and to the pattern in the same PR.
- **The prefix is also the provider.** The registry uses it to show a tenant only the tools of providers it has connected (`providerOf` in `packages/mcp/src/registry.ts`). So a name that breaks the pattern fails at startup (`checkDefinitions`) instead of becoming a tool that is never shown.
- **Resources follow the same rule** for their registered names (`github_commit`). Their URI is `github://{owner}/{repo}/commits/{sha}`.
- **After the prefix, say what the tool does.** Read tools usually use `list_` or `get_` (`github_list_repos`), but a plain name is fine when it reads better (`hub_whoami`). Nothing enforces this part; only the prefix and the snake_case shape are checked. Write tools (a later phase) will use a verb that says what changes (`github_create_issue`) and will only create a proposal, never act directly.
- **Descriptions name the neighbouring tool** to use instead, and a test checks it (`packages/mcp/test/tools/index.test.ts`).

## Consequences

- Renaming or removing a tool, an argument or a prompt is a breaking change for connected clients. The PR description must say so.
- The `tools/list` snapshot (`packages/mcp/test/tools-list-snapshot.test.ts`) fails on any change to a name, description or schema, so a rename can't go unnoticed. A changed snapshot is updated with `pnpm --filter @hub/mcp exec vitest run -u`, and the PR says what changed and why.
- Adding a provider is a small, visible change: one prefix in the pattern, plus its tools.
- Revisit this ADR if the MCP spec adds namespacing for tools, or if a provider needs a name the pattern can't express.
