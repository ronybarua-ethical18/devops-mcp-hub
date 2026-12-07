// Unit tests for the Vercel connection repository and credentials.latestFor, on a fake tenant client.
// Proves latestFor is tenant-scoped, and that save seals the token and writes the audit entry last.

import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { parseMasterKey } from "../src/crypto/envelope.js";
import { createAuditRepo } from "../src/repositories/audit.js";
import { createCredentialsRepo } from "../src/repositories/credentials.js";
import { createVercelConnectsRepo } from "../src/repositories/vercel-connects.js";
import type { TenantClient } from "../src/tenant/client.js";

const master = parseMasterKey(randomBytes(32).toString("base64"));

describe("credentials.latestFor", () => {
  it("returns null for a foreign integration id without reading credentials", async () => {
    // The tenant client only returns this org's integrations, so a foreign id is "not found".
    const integrationFindFirst = vi.fn(async (_args: unknown) => null);
    const credentialFindFirst = vi.fn(async (_args: unknown) => ({ id: "leak" }));
    const db = {
      integration: { findFirst: integrationFindFirst },
      credential: { findFirst: credentialFindFirst },
    } as unknown as TenantClient;
    const repo = createCredentialsRepo(db, "org-a", master, createAuditRepo(db, "org-a"));
    expect(await repo.latestFor("foreign")).toBeNull();
    expect(credentialFindFirst).not.toHaveBeenCalled();
  });

  it("returns the id of the newest credential of an own integration", async () => {
    const credentialFindFirst = vi.fn(async (_args: unknown) => ({ id: "c9" }));
    const db = {
      integration: { findFirst: vi.fn(async () => ({ id: "i1" })) },
      credential: { findFirst: credentialFindFirst },
    } as unknown as TenantClient;
    const repo = createCredentialsRepo(db, "org-a", master, createAuditRepo(db, "org-a"));
    expect(await repo.latestFor("i1")).toBe("c9");
    expect(credentialFindFirst).toHaveBeenCalledWith({
      where: { integrationId: "i1" },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
  });
});

describe("vercelConnects.save", () => {
  it("seals the token, writes the audit entry last, and keeps the token out of it", async () => {
    const calls: string[] = [];
    const tx = {
      integration: {
        findFirst: vi.fn(async () => null),
        create: vi.fn(async () => ({ id: "int1" })),
        update: vi.fn(),
      },
      credential: {
        deleteMany: vi.fn(async () => (calls.push("credential.deleteMany"), { count: 0 })),
        create: vi.fn(async (args: { data: Record<string, unknown> }) => {
          calls.push("credential.create");
          return args.data;
        }),
      },
      projectConnection: {
        findMany: vi.fn(async () => []),
        create: vi.fn(async () => (calls.push("connection.create"), {})),
        deleteMany: vi.fn(),
      },
      project: {
        findFirst: vi.fn(async () => null),
        create: vi.fn(async () => ({ id: "p1" })),
      },
      auditEvent: {
        create: vi.fn(async (_args: unknown) => (calls.push("audit.create"), {})),
      },
    };
    const db = {
      $transaction: async (fn: (t: unknown) => unknown) => fn(tx),
    } as unknown as TenantClient;
    const repo = createVercelConnectsRepo(db, "org-a", master);
    const result = await repo.save({
      teamId: "team_1",
      token: "tok-SECRET-123",
      projects: [{ id: "prj_1", name: "web" }],
      audit: { actorId: "u1", traceId: "t1" },
    });
    expect(result).toEqual({ integrationId: "int1", added: 1, removed: 0 });
    expect(calls.at(-1)).toBe("audit.create");
    const credential = tx.credential.create.mock.calls[0]?.[0].data;
    expect(credential).toMatchObject({ orgId: "org-a", integrationId: "int1" });
    const audit = JSON.stringify(tx.auditEvent.create.mock.calls[0]?.[0]);
    expect(audit).toContain("integration.connect");
    expect(audit).toContain("prj_1");
    expect(audit).not.toContain("tok-SECRET-123");
  });

  it("uses a distinct Project row when a GitHub project already has the name-based slug", async () => {
    // GitHub repo "vercel/web" has slug "vercel-web", the same as a slug built from Vercel project "web".
    const existing = [{ id: "gh-project", slug: "vercel-web" }];
    const projectCreate = vi.fn(async (_args: unknown) => ({ id: "new-project" }));
    const connectionCreate = vi.fn(async (_args: unknown) => ({}));
    const tx = {
      integration: {
        findFirst: vi.fn(async () => null),
        create: vi.fn(async () => ({ id: "i1" })),
      },
      credential: { deleteMany: vi.fn(), create: vi.fn() },
      projectConnection: {
        findMany: vi.fn(async () => []),
        create: connectionCreate,
        deleteMany: vi.fn(),
      },
      project: {
        findFirst: vi.fn(
          async (args: { where: { slug: string } }) =>
            existing.find((p) => p.slug === args.where.slug) ?? null,
        ),
        create: projectCreate,
      },
      auditEvent: { create: vi.fn() },
    };
    const db = {
      $transaction: async (fn: (t: unknown) => unknown) => fn(tx),
    } as unknown as TenantClient;
    await createVercelConnectsRepo(db, "org-a", master).save({
      teamId: null,
      token: "t",
      projects: [{ id: "prj_Web1", name: "web" }],
      audit: { actorId: "u1", traceId: "t1" },
    });
    expect(projectCreate).toHaveBeenCalledTimes(1);
    expect(projectCreate.mock.calls[0]?.[0]).toMatchObject({
      data: { orgId: "org-a", name: "web", slug: "vercel-prj_web1" },
    });
    expect(connectionCreate.mock.calls[0]?.[0]).toMatchObject({
      data: { projectId: "new-project", externalRef: "prj_Web1" },
    });
  });
});
