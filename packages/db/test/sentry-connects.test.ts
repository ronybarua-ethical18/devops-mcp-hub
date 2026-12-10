// Unit tests for the Sentry connection repository on a fake tenant client.
// Proves the region-qualified account id, the id-based project slug, the sealed token and the audit entry.

import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { parseMasterKey } from "../src/crypto/envelope.js";
import { createSentryConnectsRepo } from "../src/repositories/sentry-connects.js";
import type { TenantClient } from "../src/tenant/client.js";
import { scopeArgs } from "../src/tenant/scope.js";

const master = parseMasterKey(randomBytes(32).toString("base64"));

function fakeTx() {
  const calls: string[] = [];
  const tx = {
    integration: {
      findFirst: vi.fn(async (_args: unknown) => null),
      create: vi.fn(async (_args: unknown) => ({ id: "int1" })),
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
      create: vi.fn(async (_args: unknown) => (calls.push("connection.create"), {})),
      deleteMany: vi.fn(),
    },
    project: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async (_args: unknown) => ({ id: "p1" })),
      findMany: vi.fn(async (_args: unknown): Promise<Array<{ id: string; name: string }>> => []),
      update: vi.fn(async (_args: unknown) => ({})),
    },
    auditEvent: { create: vi.fn(async (_args: unknown) => (calls.push("audit.create"), {})) },
  };
  // Every call's arguments go through the real tenant rules first, so the fake can't hide a query the
  // tenant client would refuse (such as selecting a relation).
  const MODELS: Record<string, string> = {
    integration: "Integration",
    credential: "Credential",
    projectConnection: "ProjectConnection",
    project: "Project",
    auditEvent: "AuditEvent",
  };
  const guarded = Object.fromEntries(
    Object.entries(tx).map(([key, methods]) => [
      key,
      Object.fromEntries(
        Object.entries(methods).map(([op, fn]) => [
          op,
          (args: unknown) => {
            scopeArgs(MODELS[key] ?? key, op, args, "org-a");
            return (fn as (a: unknown) => unknown)(args);
          },
        ]),
      ),
    ]),
  );
  const db = {
    $transaction: async (fn: (t: unknown) => unknown) => fn(guarded),
  } as unknown as TenantClient;
  return { tx, db, calls };
}

describe("sentryConnects.save", () => {
  it("stores region:org, seals the token, slugs projects by id and audits last without the token", async () => {
    const { tx, db, calls } = fakeTx();
    const result = await createSentryConnectsRepo(db, "org-a", master).save({
      region: "de",
      org: "acme",
      token: "tok-SECRET-456",
      scopes: [],
      projects: [{ id: "4505278496", slug: "web" }],
      audit: { actorId: "u1", traceId: "t1" },
    });
    expect(result).toEqual({ integrationId: "int1", added: 1, removed: 0 });
    expect(tx.integration.findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { provider: "sentry", externalAccountId: "de:acme" },
    });
    expect(tx.integration.create.mock.calls[0]?.[0]).toMatchObject({
      data: { orgId: "org-a", provider: "sentry", externalAccountId: "de:acme", scopes: [] },
    });
    expect(tx.project.create.mock.calls[0]?.[0]).toMatchObject({
      data: { orgId: "org-a", name: "web", slug: "sentry-4505278496" },
    });
    expect(tx.projectConnection.create.mock.calls[0]?.[0]).toMatchObject({
      data: { projectId: "p1", integrationId: "int1", externalRef: "4505278496" },
    });
    expect(calls.at(-1)).toBe("audit.create");
    const audit = JSON.stringify(tx.auditEvent.create.mock.calls[0]?.[0]);
    expect(audit).toContain("integration.connect");
    expect(audit).toContain("sentry:de:acme");
    expect(audit).toContain("4505278496");
    expect(audit).not.toContain("tok-SECRET-456");
  });

  const reconnect = (name: string) => ({
    region: "de" as const,
    org: "acme",
    token: "tok-2",
    scopes: [],
    projects: [{ id: "4505278496", slug: name }],
    audit: { actorId: "u1", traceId: "t2" },
  });
  const existing = [{ id: "c1", externalRef: "4505278496", projectId: "p1" }];

  it("a project renamed on Sentry gets its new name on reconnect, keyed by the stable id", async () => {
    const { tx, db } = fakeTx();
    tx.integration.findFirst.mockResolvedValueOnce({ id: "int1" } as never);
    tx.projectConnection.findMany.mockResolvedValueOnce(existing as never);
    tx.project.findMany.mockResolvedValueOnce([{ id: "p1", name: "web" }]);
    const result = await createSentryConnectsRepo(db, "org-a", master).save(reconnect("web-app"));
    expect(result).toEqual({ integrationId: "int1", added: 0, removed: 0 });
    expect(tx.project.update).toHaveBeenCalledWith({
      where: { id: "p1" },
      data: { name: "web-app" },
    });
    expect(tx.project.create).not.toHaveBeenCalled();
    expect(JSON.stringify(tx.auditEvent.create.mock.calls[0]?.[0])).toContain('"renamed":1');
    expect(JSON.stringify(tx.auditEvent.create.mock.calls[0]?.[0])).not.toContain("web-app");
  });

  it("an unchanged name is not written again", async () => {
    const { tx, db } = fakeTx();
    tx.integration.findFirst.mockResolvedValueOnce({ id: "int1" } as never);
    tx.projectConnection.findMany.mockResolvedValueOnce(existing as never);
    tx.project.findMany.mockResolvedValueOnce([{ id: "p1", name: "web" }]);
    await createSentryConnectsRepo(db, "org-a", master).save(reconnect("web"));
    expect(tx.project.update).not.toHaveBeenCalled();
  });
});
