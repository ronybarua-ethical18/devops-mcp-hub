// Tests for linking a GitHub installation to an org: every check must pass before anything is written.
// Uses fake App, GitHub client and repos; no database, no network.

import { describe, expect, it, vi } from "vitest";
import { GithubError } from "@hub/integrations";
import type { InstallationInfo, Repository } from "@hub/integrations";
import {
  InstallLinkError,
  linkGithubInstallation,
  MAX_INSTALL_REPOS,
} from "../../src/github/index.js";

const input = { installationId: "123", setupAction: "install" as const, traceId: "t1" };

function info(overrides: Partial<InstallationInfo> = {}): InstallationInfo {
  return {
    id: "123",
    appId: "77",
    account: { login: "acme", type: "Organization" },
    suspended: false,
    repositorySelection: "all",
    ...overrides,
  };
}

function repo(owner: string, name: string): Repository {
  return {
    id: 1,
    owner,
    name,
    fullName: `${owner}/${name}`,
    private: false,
    defaultBranch: "main",
    url: `https://github.com/${owner}/${name}`,
  };
}

function setup(
  options: {
    info?: InstallationInfo;
    pages?: Repository[][];
    appError?: unknown;
    listError?: unknown;
  } = {},
) {
  const pages = options.pages ?? [[repo("acme", "api"), repo("acme", "web")]];
  let call = 0;
  const app = {
    getInstallation: vi.fn(async () => {
      if (options.appError !== undefined) throw options.appError;
      return options.info ?? info();
    }),
  };
  const github = {
    listRepositories: vi.fn(async () => {
      if (options.listError !== undefined) throw options.listError;
      const items = pages[call] ?? [];
      call += 1;
      return { items, nextCursor: call < pages.length ? `c${call}` : null };
    }),
  };
  const installs = {
    save: vi.fn(async () => ({ integrationId: "i1", added: 2, removed: 0 })),
  };
  const deps = { app, github, installs, appId: "77" };
  return { deps, app, github, installs };
}

async function failure(promise: Promise<unknown>): Promise<InstallLinkError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof InstallLinkError) return error;
    throw error;
  }
  throw new Error("expected InstallLinkError");
}

describe("linkGithubInstallation", () => {
  it("returns pending for a request with no GitHub call and no write", async () => {
    const t = setup();
    const result = await linkGithubInstallation(t.deps, { ...input, setupAction: "request" });
    expect(result).toEqual({ kind: "pending" });
    expect(t.app.getInstallation).not.toHaveBeenCalled();
    expect(t.github.listRepositories).not.toHaveBeenCalled();
    expect(t.installs.save).not.toHaveBeenCalled();
  });

  it("rejects an installation of another App", async () => {
    const t = setup({ info: info({ appId: "99" }) });
    expect((await failure(linkGithubInstallation(t.deps, input))).kind).toBe("not_usable");
    expect(t.installs.save).not.toHaveBeenCalled();
  });

  it("rejects a suspended installation", async () => {
    const t = setup({ info: info({ suspended: true }) });
    expect((await failure(linkGithubInstallation(t.deps, input))).kind).toBe("not_usable");
    expect(t.installs.save).not.toHaveBeenCalled();
  });

  it("saves repos from every page as owner/repo", async () => {
    const t = setup({ pages: [[repo("acme", "a")], [repo("acme", "b")], [repo("acme", "c")]] });
    const result = await linkGithubInstallation(t.deps, input);
    expect(result).toEqual({ kind: "linked", repos: 3 });
    expect(t.installs.save).toHaveBeenCalledWith({
      installationId: "123",
      repos: ["acme/a", "acme/b", "acme/c"],
      audit: expect.objectContaining({ metadata: { repos: 3, setupAction: "install" } }) as unknown,
    });
    expect(t.github.listRepositories).toHaveBeenCalledTimes(3);
    expect(t.github.listRepositories).toHaveBeenNthCalledWith(1, "123", {
      limit: 50,
      cursor: undefined,
    });
    expect(t.github.listRepositories).toHaveBeenNthCalledWith(2, "123", {
      limit: 50,
      cursor: "c1",
    });
  });

  it("rejects more than the repo limit without saving", async () => {
    const many = Array.from({ length: MAX_INSTALL_REPOS + 1 }, (_, i) => repo("acme", `r${i}`));
    const pages = Array.from({ length: 11 }, (_, i) => many.slice(i * 50, (i + 1) * 50));
    const t = setup({ pages });
    expect((await failure(linkGithubInstallation(t.deps, input))).kind).toBe("too_many_repos");
    expect(t.installs.save).not.toHaveBeenCalled();
  });

  it("accepts exactly the repo limit", async () => {
    const all = Array.from({ length: MAX_INSTALL_REPOS }, (_, i) => repo("acme", `r${i}`));
    const pages = Array.from({ length: 10 }, (_, i) => all.slice(i * 50, (i + 1) * 50));
    const t = setup({ pages });
    expect(await linkGithubInstallation(t.deps, input)).toEqual({
      kind: "linked",
      repos: MAX_INSTALL_REPOS,
    });
  });

  it.each(["not_found", "invalid_input"] as const)(
    "maps a %s GithubError from getInstallation to not_usable, keeping the kind",
    async (kind) => {
      const t = setup({ appError: new GithubError(kind, { status: 404 }) });
      const error = await failure(linkGithubInstallation(t.deps, input));
      expect(error.kind).toBe("not_usable");
      expect(error.githubKind).toBe(kind);
      expect(t.github.listRepositories).not.toHaveBeenCalled();
      expect(t.installs.save).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "getInstallation",
      "unauthorized",
      { appError: new GithubError("unauthorized", { status: 401 }) },
    ],
    ["getInstallation", "timeout", { appError: new GithubError("timeout") }],
    ["listRepositories", "upstream", { listError: new GithubError("upstream") }],
    ["listRepositories", "not_found", { listError: new GithubError("not_found") }],
  ] as const)(
    "maps a GithubError from %s (%s) to upstream, keeps the kind and saves nothing",
    async (_name, kind, options) => {
      const t = setup(options);
      const error = await failure(linkGithubInstallation(t.deps, input));
      expect(error.kind).toBe("upstream");
      expect(error.githubKind).toBe(kind);
      expect(t.installs.save).not.toHaveBeenCalled();
    },
  );

  it("keeps only the GitHub error kind, never its message", async () => {
    const t = setup({
      appError: new GithubError("unauthorized", { status: 401, detail: "secret-detail" }),
    });
    const error = await failure(linkGithubInstallation(t.deps, input));
    expect(error.message).not.toContain("secret-detail");
    expect(JSON.stringify({ ...error, message: error.message })).not.toContain("secret-detail");
  });

  it("has no GitHub kind for its own checks", async () => {
    const t = setup({ info: info({ appId: "99" }) });
    expect((await failure(linkGithubInstallation(t.deps, input))).githubKind).toBeUndefined();
  });

  it("lets other errors pass through unchanged", async () => {
    const boom = new Error("boom");
    const t = setup({ listError: boom });
    await expect(linkGithubInstallation(t.deps, input)).rejects.toBe(boom);
  });

  it("passes the audit entry to save (one transaction) and returns linked", async () => {
    const t = setup();
    const result = await linkGithubInstallation(t.deps, input);
    expect(result).toEqual({ kind: "linked", repos: 2 });
    expect(t.installs.save).toHaveBeenCalledTimes(1);
    expect(t.installs.save).toHaveBeenCalledWith({
      installationId: "123",
      repos: ["acme/api", "acme/web"],
      audit: {
        actorId: "github-setup",
        action: "github.installation_linked",
        target: "github:installation:123",
        outcome: "ok",
        traceId: "t1",
        metadata: { repos: 2, setupAction: "install" },
      },
    });
  });

  it("needs no separate audit dependency", async () => {
    const t = setup();
    expect(Object.keys(t.deps)).not.toContain("audit");
    // A stray audit dep would be ignored: core writes nothing outside save.
    const append = vi.fn();
    await linkGithubInstallation({ ...t.deps, audit: { append } } as typeof t.deps, input);
    expect(append).not.toHaveBeenCalled();
  });

  it("is not linked when save (and with it the audit write) fails", async () => {
    const t = setup();
    const boom = new Error("audit insert failed");
    t.installs.save.mockRejectedValueOnce(boom);
    await expect(linkGithubInstallation(t.deps, input)).rejects.toBe(boom);
  });
});
