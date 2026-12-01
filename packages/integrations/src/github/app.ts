// Reads facts about the GitHub App itself (not a repo) using the App JWT, e.g. one installation.
// Used to confirm an installation id really belongs to this App; the JWT never leaves this file.

import { createAppJwtSigner, type InstallationTokenProviderOptions } from "./app-auth.js";
import { GithubError } from "./errors.js";
import {
  DEFAULT_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  GITHUB_HEADERS,
  errorForStatus,
  readJson,
  send,
} from "./http.js";
import { installationSchema } from "./schemas.js";

export interface InstallationInfo {
  id: string;
  appId: string;
  account: { login: string; type: "User" | "Organization" };
  suspended: boolean;
  repositorySelection: "all" | "selected";
}

export interface GithubApp {
  /** The installation with this id, as GitHub reports it to the App. Throws not_found if it is not ours. */
  getInstallation(installationId: string): Promise<InstallationInfo>;
}

export function createGithubApp(options: InstallationTokenProviderOptions): GithubApp {
  const { baseUrl = DEFAULT_BASE_URL, timeoutMs = DEFAULT_TIMEOUT_MS, now = Date.now } = options;
  const appJwt = createAppJwtSigner(options);

  return {
    async getInstallation(installationId) {
      // The id comes from a browser redirect, so it is untrusted: digits only, never into a path as-is.
      if (!/^\d+$/.test(installationId)) {
        throw new GithubError("invalid_input", { detail: "installation id must be numeric" });
      }
      const jwt = await appJwt();
      const response = await send(
        `${baseUrl}/app/installations/${installationId}`,
        { method: "GET", headers: { ...GITHUB_HEADERS, authorization: `Bearer ${jwt}` } },
        timeoutMs,
      );
      if (!response.ok) throw errorForStatus(response, now());
      const body = await readJson(response, installationSchema);
      return {
        id: String(body.id),
        appId: String(body.app_id),
        account: { login: body.account.login, type: body.account.type },
        suspended: body.suspended_at !== null,
        repositorySelection: body.repository_selection,
      };
    },
  };
}
