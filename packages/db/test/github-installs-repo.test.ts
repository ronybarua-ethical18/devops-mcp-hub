// Tests for the GitHub install re-sync repository: integration, projects, connections, stale removal.
// Uses a fake tenant client: spies live on the transaction handle, and the outer client throws if used.
// Also covers a reinstall under a new installation id, and the audit entry written through the same transaction.

import { describe, expect, it, vi } from "vitest";
import { createGithubInstallsRepo, projectSlug } from "../src/repositories/github-installs.js";
import type { TenantClient } from "../src/tenant/client.js";

interface Seed {
  integration?: { id: string; status: string } | null;
  projects?: Array<{ id: string; slug: string }>;
  /** `integrationId` defaults to "i1", the id of the seeded integration. */
  connections?: Array<{ id: string; externalRef: string; integrationId?: string }>;
  /** Every integration of the org other than the one being saved, as integration.findMany sees them. */
  others?: Array<{ id: string; provider: string }>;
  /** Makes auditEvent.create reject, like a database error inside the transaction. */
  auditError?: Error;
}

type IdFilter = string | { in: string[] } | { not: string };

/** Like the database: match an id against an equals, `in` or `not` filter. */
function matchesId(id: string, filter: IdFilter | undefined): boolean {
  if (filter === undefined) return true;
  if (typeof filter === "string") return id === filter;
  if ("in" in filter) return filter.in.includes(id);
  return id !== filter.not;
}

/** The only operations the tenant client allows this repo to use. */
const ALLOWED = new Set(["findFirst", "findMany", "create", "update", "updateMany", "deleteMany"]);

function setup(seed: Seed = {}) {
  let n = 0;
  const nextId = (prefix: string) => `${prefix}${++n}`;
  const integrationFindFirst = vi.fn(async (_args: unknown) => seed.integration ?? null);
  const integrationCreate = vi.fn(async (_args: unknown) => ({ id: "new-int" }));
  const integrationUpdate = vi.fn(async (_args: unknown) => ({ id: seed.integration?.id }));
  const integrationFindMany = vi.fn(async (args: unknown) => {
    const where = (args as { where: { provider?: string; id?: IdFilter } }).where;
    return (seed.others ?? [])
      .filter((i) => where.provider === undefined || i.provider === where.provider)
      .filter((i) => matchesId(i.id, where.id))
      .map((i) => ({ id: i.id }));
  });
  const integrationUpdateMany = vi.fn(async (_args: unknown) => ({ count: 1 }));
  const projectFindFirst = vi.fn(async (args: unknown) => {
    const slug = (args as { where: { slug: string } }).where.slug;
    return seed.projects?.find((p) => p.slug === slug) ?? null;
  });
  const projectCreate = vi.fn(async (_args: unknown) => ({ id: nextId("new-p") }));
  // Like the database: only rows of the integration asked for come back.
  const connectionFindMany = vi.fn(async (args: unknown) => {
    const wanted = (args as { where: { integrationId: IdFilter } }).where.integrationId;
    return (seed.connections ?? [])
      .map((c) => ({ ...c, integrationId: c.integrationId ?? "i1" }))
      .filter((c) => matchesId(c.integrationId, wanted));
  });
  const connectionCreate = vi.fn(async (_args: unknown) => ({ id: nextId("new-c") }));
  const connectionDeleteMany = vi.fn(async (_args: unknown) => ({ count: 0 }));
  const auditCreate = vi.fn(async (_args: unknown): Promise<unknown> => {
    if (seed.auditError !== undefined) throw seed.auditError;
    return { id: "a1" };
  });
  const tx: Record<string, Record<string, unknown>> = {
    integration: {
      findFirst: integrationFindFirst,
      findMany: integrationFindMany,
      create: integrationCreate,
      update: integrationUpdate,
      updateMany: integrationUpdateMany,
    },
    project: { findFirst: projectFindFirst, create: projectCreate },
    projectConnection: {
      findMany: connectionFindMany,
      create: connectionCreate,
      deleteMany: connectionDeleteMany,
    },
    auditEvent: { create: auditCreate },
  };
  // Any model call on the outer client (outside the transaction) fails the test.
  const outside = () => {
    throw new Error("model call made outside the transaction");
  };
  const db: Record<string, unknown> = {
    integration: {
      findFirst: outside,
      findMany: outside,
      create: outside,
      update: outside,
      updateMany: outside,
    },
    project: { findFirst: outside, create: outside },
    projectConnection: { findMany: outside, create: outside, deleteMany: outside },
    auditEvent: { create: outside },
  };
  const $transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(tx));
  db["$transaction"] = $transaction;
  return {
    repo: createGithubInstallsRepo(db as unknown as TenantClient, "org1"),
    tx,
    $transaction,
    connectionFindMany,
    integrationFindMany,
    integrationUpdateMany,
    integrationCreate,
    integrationUpdate,
    projectCreate,
    connectionCreate,
    connectionDeleteMany,
    auditCreate,
  };
}

/** The entry core passes; the repo adds orgId and the added/removed counts. */
const audit = {
  actorId: "github-setup",
  action: "github.installation_linked",
  target: "github:installation:123",
  outcome: "ok",
  traceId: "t1",
  metadata: { repos: 1, setupAction: "install" },
};

describe("projectSlug", () => {
  it("lowercases and turns separators into dashes", () => {
    expect(projectSlug("Acme/My_API")).toBe("acme-my-api");
  });
});

describe("github installs repository", () => {
  it("creates an active integration, then a project and connection per repo", async () => {
    const t = setup();
    const result = await t.repo.save({
      audit,
      installationId: "123",
      repos: ["acme/api", "acme/web"],
    });
    expect(t.integrationCreate).toHaveBeenCalledWith({
      data: {
        orgId: "org1",
        provider: "github",
        externalAccountId: "123",
        status: "active",
        scopes: [],
      },
      select: { id: true },
    });
    expect(t.integrationUpdate).not.toHaveBeenCalled();
    expect(t.projectCreate).toHaveBeenCalledTimes(2);
    expect(t.projectCreate).toHaveBeenCalledWith({
      data: { orgId: "org1", name: "acme/api", slug: "acme-api" },
      select: { id: true },
    });
    expect(t.connectionCreate).toHaveBeenCalledTimes(2);
    expect(t.connectionCreate).toHaveBeenCalledWith({
      data: {
        orgId: "org1",
        projectId: "new-p1",
        integrationId: "new-int",
        externalRef: "acme/api",
      },
    });
    expect(result).toEqual({ integrationId: "new-int", added: 2, removed: 0 });
  });

  it("reactivates a revoked integration instead of creating one", async () => {
    const t = setup({ integration: { id: "i1", status: "revoked" } });
    const result = await t.repo.save({ audit, installationId: "123", repos: [] });
    expect(t.integrationCreate).not.toHaveBeenCalled();
    expect(t.integrationUpdate).toHaveBeenCalledWith({
      where: { id: "i1" },
      data: { status: "active" },
    });
    expect(result.integrationId).toBe("i1");
  });

  it("reuses a project with the same slug", async () => {
    const t = setup({
      integration: { id: "i1", status: "active" },
      projects: [{ id: "p1", slug: "acme-api" }],
    });
    await t.repo.save({ audit, installationId: "123", repos: ["Acme/API"] });
    expect(t.projectCreate).not.toHaveBeenCalled();
    expect(t.connectionCreate).toHaveBeenCalledWith({
      data: { orgId: "org1", projectId: "p1", integrationId: "i1", externalRef: "Acme/API" },
    });
  });

  it("does not create a connection for a repo already connected, ignoring case", async () => {
    const t = setup({
      integration: { id: "i1", status: "active" },
      connections: [{ id: "c1", externalRef: "acme/api" }],
    });
    const result = await t.repo.save({ audit, installationId: "123", repos: ["Acme/API"] });
    expect(t.connectionCreate).not.toHaveBeenCalled();
    expect(t.projectCreate).not.toHaveBeenCalled();
    expect(t.connectionDeleteMany).not.toHaveBeenCalled();
    expect(result).toEqual({ integrationId: "i1", added: 0, removed: 0 });
  });

  it("deletes exactly the connections whose repo is no longer listed", async () => {
    const t = setup({
      integration: { id: "i1", status: "active" },
      connections: [
        { id: "c1", externalRef: "acme/api" },
        { id: "c2", externalRef: "acme/gone" },
        { id: "c3", externalRef: "acme/gone2" },
      ],
    });
    const result = await t.repo.save({ audit, installationId: "123", repos: ["acme/api"] });
    expect(t.connectionDeleteMany).toHaveBeenCalledWith({ where: { id: { in: ["c2", "c3"] } } });
    expect(result).toEqual({ integrationId: "i1", added: 0, removed: 2 });
  });

  it("only looks at, and only deletes, connections of this integration", async () => {
    const t = setup({
      integration: { id: "i1", status: "active" },
      connections: [
        { id: "c1", externalRef: "acme/api" },
        { id: "c2", externalRef: "acme/gone" },
        { id: "v1", externalRef: "acme/vercel-project", integrationId: "vercel-int" },
        { id: "g2", externalRef: "other/repo", integrationId: "other-github-install" },
      ],
    });
    const result = await t.repo.save({ audit, installationId: "123", repos: ["acme/api"] });
    expect(t.connectionFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { integrationId: "i1" } }),
    );
    expect(t.connectionDeleteMany).toHaveBeenCalledWith({ where: { id: { in: ["c2"] } } });
    expect(result.removed).toBe(1);
  });

  it("runs the whole save inside one transaction", async () => {
    const t = setup();
    await t.repo.save({ audit, installationId: "123", repos: ["acme/api"] });
    expect(t.$transaction).toHaveBeenCalledTimes(1);
  });

  describe("audit entry", () => {
    it("writes the audit entry through tx with the scoped org and the sync counts", async () => {
      const t = setup({
        integration: { id: "i1", status: "active" },
        connections: [{ id: "c2", externalRef: "acme/gone" }],
      });
      await t.repo.save({ audit, installationId: "123", repos: ["acme/api"] });
      expect(t.auditCreate).toHaveBeenCalledTimes(1);
      expect(t.auditCreate).toHaveBeenCalledWith({
        data: {
          orgId: "org1",
          actorId: "github-setup",
          action: "github.installation_linked",
          target: "github:installation:123",
          outcome: "ok",
          traceId: "t1",
          metadata: { repos: 1, setupAction: "install", added: 1, removed: 1 },
        },
      });
      expect(t.$transaction).toHaveBeenCalledTimes(1);
      // Written last, so the counts are final.
      const last = Math.max(
        ...t.connectionCreate.mock.invocationCallOrder,
        ...t.connectionDeleteMany.mock.invocationCallOrder,
      );
      expect(t.auditCreate.mock.invocationCallOrder[0]).toBeGreaterThan(last);
    });

    it("rejects the save when the audit write fails, so the transaction rolls back", async () => {
      const boom = new Error("audit insert failed");
      const t = setup({ auditError: boom });
      await expect(t.repo.save({ audit, installationId: "123", repos: ["acme/api"] })).rejects.toBe(
        boom,
      );
      // The rejection comes out of the $transaction callback, which is what makes Prisma roll back.
      expect(t.$transaction).toHaveBeenCalledTimes(1);
      await expect(t.$transaction.mock.results[0]?.value).rejects.toBe(boom);
    });
  });

  describe("reinstall under a new installation id", () => {
    // Old installation "old" (same GitHub account) still holds acme/api; the new one is "i1".
    const reinstall = (extra: Seed = {}) =>
      setup({
        integration: { id: "i1", status: "active" },
        others: [{ id: "old", provider: "github" }, ...(extra.others ?? [])],
        connections: [
          { id: "o1", externalRef: "Acme/API", integrationId: "old" },
          ...(extra.connections ?? []),
        ],
      });

    it("deletes the old installation's connection to a listed repo and revokes it once empty", async () => {
      const t = reinstall();
      const result = await t.repo.save({ audit, installationId: "123", repos: ["acme/api"] });
      expect(t.integrationFindMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { provider: "github", id: { not: "i1" } } }),
      );
      expect(t.connectionDeleteMany).toHaveBeenCalledWith({ where: { id: { in: ["o1"] } } });
      expect(t.integrationUpdateMany).toHaveBeenCalledWith({
        where: { id: { in: ["old"] } },
        data: { status: "revoked" },
      });
      expect(t.connectionCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({ integrationId: "i1", externalRef: "acme/api" }),
      });
      expect(result).toEqual({ integrationId: "i1", added: 1, removed: 1 });
    });

    it("keeps an old installation active while it still has other repos", async () => {
      const t = reinstall({
        connections: [{ id: "o2", externalRef: "acme/other", integrationId: "old" }],
      });
      await t.repo.save({ audit, installationId: "123", repos: ["acme/api"] });
      expect(t.connectionDeleteMany).toHaveBeenCalledWith({ where: { id: { in: ["o1"] } } });
      expect(t.integrationUpdateMany).not.toHaveBeenCalled();
    });

    it("leaves a github integration with no overlapping repo untouched", async () => {
      const t = reinstall({
        others: [{ id: "g2", provider: "github" }],
        connections: [{ id: "x1", externalRef: "other/repo", integrationId: "g2" }],
      });
      await t.repo.save({ audit, installationId: "123", repos: ["acme/api"] });
      const deleted = t.connectionDeleteMany.mock.calls.flatMap(
        (c) => (c[0] as { where: { id: { in: string[] } } }).where.id.in,
      );
      expect(deleted).not.toContain("x1");
      const revoked = t.integrationUpdateMany.mock.calls.flatMap(
        (c) => (c[0] as { where: { id: { in: string[] } } }).where.id.in,
      );
      expect(revoked).not.toContain("g2");
    });

    it("leaves a Vercel connection to the same name untouched", async () => {
      const t = reinstall({
        others: [{ id: "vercel-int", provider: "vercel" }],
        connections: [{ id: "v1", externalRef: "acme/api", integrationId: "vercel-int" }],
      });
      await t.repo.save({ audit, installationId: "123", repos: ["acme/api"] });
      expect(t.connectionDeleteMany).toHaveBeenCalledTimes(1);
      expect(t.connectionDeleteMany).toHaveBeenCalledWith({ where: { id: { in: ["o1"] } } });
      for (const call of t.connectionFindMany.mock.calls) {
        const filter = (call[0] as { where: { integrationId: IdFilter } }).where.integrationId;
        expect(matchesId("vercel-int", filter)).toBe(false);
      }
      const revoked = t.integrationUpdateMany.mock.calls.flatMap(
        (c) => (c[0] as { where: { id: { in: string[] } } }).where.id.in,
      );
      expect(revoked).not.toContain("vercel-int");
    });

    it("uses only tenant-client operations on tx, with no relation traversal", async () => {
      const t = reinstall();
      await t.repo.save({ audit, installationId: "123", repos: ["acme/api", "acme/web"] });
      expect(t.$transaction).toHaveBeenCalledTimes(1);
      let calls = 0;
      for (const [model, ops] of Object.entries(t.tx)) {
        for (const [operation, fn] of Object.entries(ops)) {
          const spy = fn as ReturnType<typeof vi.fn>;
          if (spy.mock.calls.length === 0) continue;
          expect(ALLOWED.has(operation), `${model}.${operation}`).toBe(true);
          for (const [args] of spy.mock.calls) {
            calls += 1;
            const text = JSON.stringify(args);
            for (const relation of ['integration"', 'project"', "connections", "include"]) {
              expect(text, `${model}.${operation} args`).not.toContain(`"${relation}`);
            }
          }
        }
      }
      expect(calls).toBeGreaterThan(0);
    });
  });
});
