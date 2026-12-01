// Public entry of the core GitHub services: the read service, the installation linker, their result types and errors.
// Input helpers stay internal.

export { createGithubReadService, MAX_COMMIT_FILES } from "./service.js";
export type {
  CommitDetail,
  GithubReadDeps,
  GithubReadService,
  PullRequestList,
  RepoList,
} from "./service.js";
export { GithubReadError, HINTS } from "./errors.js";
export type { GithubReadErrorKind } from "./errors.js";

export { InstallLinkError, linkGithubInstallation, MAX_INSTALL_REPOS } from "./install.js";
export type { InstallLinkErrorKind, LinkGithubInstallationDeps, LinkResult } from "./install.js";
