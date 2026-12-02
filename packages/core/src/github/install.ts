// Links a GitHub App installation to an org: checks it, lists its repos, then saves them with one audit entry atomically.
// Nothing is written unless every check passes; the installation id comes from an untrusted browser redirect.

import type { GithubInstallsRepo } from "@hub/db";
import { GithubError } from "@hub/integrations";
import type { GithubApp, GithubClient, GithubErrorKind, InstallationInfo } from "@hub/integrations";

export const MAX_INSTALL_REPOS = 500;
const PAGE_SIZE = 50;

export type LinkResult = { kind: "linked"; repos: number } | { kind: "pending" };

export type InstallLinkErrorKind = "not_usable" | "too_many_repos" | "upstream";

const MESSAGES: Record<InstallLinkErrorKind, string> = {
  not_usable: "GitHub installation cannot be used",
  too_many_repos: "GitHub installation has too many repos",
  upstream: "GitHub did not answer properly",
};

export class InstallLinkError extends Error {
  readonly kind: InstallLinkErrorKind;
  /** The GitHub adapter's error kind behind this error, for logs. Only the kind: never a body or token. */
  readonly githubKind: GithubErrorKind | undefined;

  constructor(kind: InstallLinkErrorKind, githubKind?: GithubErrorKind) {
    super(MESSAGES[kind]);
    this.name = "InstallLinkError";
    this.kind = kind;
    this.githubKind = githubKind;
  }
}

/** Kinds GitHub gives for an installation id the App JWT cannot see: another App's, or made up. */
const NOT_OURS: ReadonlySet<GithubErrorKind> = new Set(["not_found", "invalid_input"]);

export interface LinkGithubInstallationDeps {
  app: Pick<GithubApp, "getInstallation">;
  github: Pick<GithubClient, "listRepositories">;
  /** Saves the repos and writes the audit entry in one transaction. */
  installs: GithubInstallsRepo;
  appId: string;
}

export async function linkGithubInstallation(
  deps: LinkGithubInstallationDeps,
  input: { installationId: string; setupAction: "install" | "update" | "request"; traceId: string },
): Promise<LinkResult> {
  // A request is waiting for an owner's approval: there is nothing to link yet.
  if (input.setupAction === "request") return { kind: "pending" };

  let info: InstallationInfo;
  try {
    info = await deps.app.getInstallation(input.installationId);
  } catch (error) {
    // With the App JWT, another App's installation or a made-up id reads as 404: not ours, not an outage.
    if (error instanceof GithubError) {
      throw new InstallLinkError(NOT_OURS.has(error.kind) ? "not_usable" : "upstream", error.kind);
    }
    throw error;
  }
  if (info.appId !== deps.appId || info.suspended) throw new InstallLinkError("not_usable");

  const repos: string[] = [];
  try {
    let cursor: string | undefined;
    do {
      const page = await deps.github.listRepositories(input.installationId, {
        limit: PAGE_SIZE,
        ...(cursor === undefined ? {} : { cursor }),
      });
      for (const repo of page.items) repos.push(`${repo.owner}/${repo.name}`);
      if (repos.length > MAX_INSTALL_REPOS) throw new InstallLinkError("too_many_repos");
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
  } catch (error) {
    if (error instanceof GithubError) throw new InstallLinkError("upstream", error.kind);
    throw error;
  }

  // The audit entry is written inside save's transaction: never a linked installation without its entry.
  await deps.installs.save({
    installationId: input.installationId,
    repos,
    audit: {
      actorId: "github-setup",
      action: "github.installation_linked",
      target: `github:installation:${input.installationId}`,
      outcome: "ok",
      traceId: input.traceId,
      metadata: { repos: repos.length, setupAction: input.setupAction },
    },
  });
  return { kind: "linked", repos: repos.length };
}
