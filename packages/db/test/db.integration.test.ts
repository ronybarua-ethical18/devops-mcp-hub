// Real-Postgres (Neon) tests: org isolation, encrypted tokens, the locked audit table, two-org GitHub install re-sync,
// the Vercel connection save, and the Auth0-subject identity lookup.
// They only run when TEST_DATABASE_URL is set; otherwise they are skipped.

import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createIdentityRepo,
  createPrisma,
  forOrg,
  parseMasterKey,
  TenantViolationError,
} from "../src/index.js";
import { createTenantClient } from "../src/tenant/client.js";

// Runs only against a disposable Neon test branch: TEST_DATABASE_URL=<direct url> pnpm test.
// audit_events rows cannot be deleted (append-only trigger), so seeded orgs are left behind.
const url = process.env["TEST_DATABASE_URL"];
const master = parseMasterKey(randomBytes(32).toString("base64"));
// Every query is a round trip to a remote Neon branch, so tests that run many of them need more than Vitest's 5 s.
const SLOW_TEST_MS = 30_000;

describe.skipIf(!url)("tenant isolation and credentials against Postgres", () => {
  const prisma = createPrisma(url ?? "");
  const run = randomUUID().slice(0, 8);
  const ids = { orgA: "", orgB: "", projectA: "", integrationA: "" };

  beforeAll(async () => {
    const orgA = await prisma.organization.create({ data: { name: "A", slug: `a-${run}` } });
    const orgB = await prisma.organization.create({ data: { name: "B", slug: `b-${run}` } });
    const project = await prisma.project.create({
      data: { orgId: orgA.id, name: "web", slug: "web" },
    });
    const integration = await prisma.integration.create({
      data: { orgId: orgA.id, provider: "github", scopes: ["repo"] },
    });
    Object.assign(ids, {
      orgA: orgA.id,
      orgB: orgB.id,
      projectA: project.id,
      integrationA: integration.id,
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const deps = { master };

  it("hides org A's project from org B on every operation", async () => {
    const b = createTenantClient(prisma, ids.orgB);
    expect(await b.project.findMany({ where: { id: ids.projectA } })).toEqual([]);
    expect(await b.project.findUnique({ where: { id: ids.projectA } })).toBeNull();
    await expect(
      b.project.update({ where: { id: ids.projectA }, data: { name: "x" } }),
    ).rejects.toThrow();
    await expect(b.project.delete({ where: { id: ids.projectA } })).rejects.toThrow();
    expect((await b.project.updateMany({ data: { name: "x" } })).count).toBe(0);
    expect((await b.project.deleteMany({})).count).toBe(0);
    await expect(b.project.findMany({ where: { orgId: ids.orgA } })).rejects.toBeInstanceOf(
      TenantViolationError,
    );
    const still = await prisma.project.findUnique({ where: { id: ids.projectA } });
    expect(still?.name).toBe("web");
  });

  it("round-trips a credential, stores no plaintext, and hides it from org B", async () => {
    const plaintext = `ghp_${randomUUID()}`;
    const a = forOrg(prisma, ids.orgA, deps);
    const { id } = await a.credentials.store({ integrationId: ids.integrationA, plaintext });
    const ctx = { actorId: "u1", traceId: run };
    expect(await a.credentials.reveal(id, ctx)).toBe(plaintext);
    expect(
      await prisma.auditEvent.count({
        where: { orgId: ids.orgA, action: "credential.reveal", target: id },
      }),
    ).toBe(1);

    const row = await prisma.credential.findUniqueOrThrow({ where: { id } });
    expect(Buffer.from(row.ciphertext).includes(Buffer.from(plaintext))).toBe(false);
    expect(row.keyVersion).toBe(1);

    expect(await forOrg(prisma, ids.orgB, deps).credentials.reveal(id, ctx)).toBeNull();
  });

  it("refuses to attach a credential to another org's integration", async () => {
    await expect(
      forOrg(prisma, ids.orgB, deps).credentials.store({
        integrationId: ids.integrationA,
        plaintext: "tok",
      }),
    ).rejects.toThrow("integration not found");
    expect(await prisma.credential.count({ where: { orgId: ids.orgB } })).toBe(0);
  });

  it("rejects a row in org B that points at org A's project, at the database", async () => {
    const b = createTenantClient(prisma, ids.orgB);
    await expect(
      b.toolPolicy.create({
        data: {
          orgId: ids.orgB,
          projectId: ids.projectA,
          toolName: "t",
          effect: "allow",
          riskTier: "read",
        },
      }),
      // P2003 is Prisma's foreign-key violation: the database refused it, not some other error.
    ).rejects.toMatchObject({ code: "P2003" });
    expect(await prisma.toolPolicy.count({ where: { orgId: ids.orgB } })).toBe(0);
  });

  it("ignores a cursor that points at another org's row", async () => {
    const b = createTenantClient(prisma, ids.orgB);
    await prisma.project.create({ data: { orgId: ids.orgB, name: "b", slug: `b-${run}` } });
    expect(await b.project.findMany({ cursor: { id: ids.projectA }, take: 5 })).toEqual([]);
  });

  it("forces organization queries onto the scope's own row", async () => {
    const b = createTenantClient(prisma, ids.orgB);
    expect((await b.organization.findMany()).map((o) => o.id)).toEqual([ids.orgB]);
    await expect(b.organization.delete({ where: { id: ids.orgA } })).rejects.toBeInstanceOf(
      TenantViolationError,
    );
  });

  it(
    "rejects UPDATE, DELETE and TRUNCATE of audit_events at the database",
    async () => {
      await forOrg(prisma, ids.orgA, deps).audit.append({
        actorId: "u1",
        action: "test.append",
        target: "x",
        outcome: "ok",
        traceId: run,
      });
      await expect(prisma.$executeRaw`UPDATE audit_events SET action = 'x'`).rejects.toThrow(
        /append-only/,
      );
      await expect(prisma.$executeRaw`DELETE FROM audit_events`).rejects.toThrow(/append-only/);
      await expect(prisma.$executeRawUnsafe("TRUNCATE audit_events")).rejects.toThrow(
        /append-only/,
      );
    },
    SLOW_TEST_MS,
  );
});

describe.skipIf(!url)("integration and connection reads against Postgres", () => {
  const prisma = createPrisma(url ?? "");
  const run = randomUUID().slice(0, 8);
  const ids = {
    orgA: "",
    orgB: "",
    orgC: "",
    activeA: "",
    revokedA: "",
    activeB: "",
    connA: "",
    connB: "",
    projectA: "",
  };
  const deps = { master };

  beforeAll(async () => {
    const orgA = await prisma.organization.create({ data: { name: "A", slug: `ra-${run}` } });
    const orgB = await prisma.organization.create({ data: { name: "B", slug: `rb-${run}` } });
    const github = { provider: "github" as const, scopes: ["contents:read"] };
    const activeA = await prisma.integration.create({
      data: { ...github, orgId: orgA.id, externalAccountId: "1001" },
    });
    const revokedA = await prisma.integration.create({
      data: { ...github, orgId: orgA.id, externalAccountId: "1002", status: "revoked" },
    });
    const activeB = await prisma.integration.create({
      data: { ...github, orgId: orgB.id, externalAccountId: "2001" },
    });
    const orgC = await prisma.organization.create({ data: { name: "C", slug: `rc-${run}` } });
    const projectA = await prisma.project.create({
      data: { orgId: orgA.id, name: "a", slug: "a" },
    });
    const projectB = await prisma.project.create({
      data: { orgId: orgB.id, name: "b", slug: "b" },
    });
    // Both orgs connect the same repo; org A also has a repo only behind its revoked integration.
    const connA = await prisma.projectConnection.create({
      data: {
        orgId: orgA.id,
        projectId: projectA.id,
        integrationId: activeA.id,
        externalRef: "acme/api",
      },
    });
    const connB = await prisma.projectConnection.create({
      data: {
        orgId: orgB.id,
        projectId: projectB.id,
        integrationId: activeB.id,
        externalRef: "acme/api",
      },
    });
    await prisma.projectConnection.create({
      data: {
        orgId: orgA.id,
        projectId: projectA.id,
        integrationId: revokedA.id,
        externalRef: "acme/old",
      },
    });
    // A real-world name with an underscore: it must still match itself after LIKE escaping.
    await prisma.projectConnection.create({
      data: {
        orgId: orgA.id,
        projectId: projectA.id,
        integrationId: activeA.id,
        externalRef: "acme/my_service",
      },
    });
    Object.assign(ids, {
      orgA: orgA.id,
      orgB: orgB.id,
      orgC: orgC.id,
      activeA: activeA.id,
      revokedA: revokedA.id,
      activeB: activeB.id,
      connA: connA.id,
      connB: connB.id,
      projectA: projectA.id,
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("lists only the org's own active integrations", async () => {
    expect(await forOrg(prisma, ids.orgA, deps).integrations.listActive("github")).toEqual([
      { id: ids.activeA, provider: "github", externalAccountId: "1001" },
    ]);
    const forB = await forOrg(prisma, ids.orgB, deps).integrations.listActive();
    expect(forB.map((i) => i.id)).toEqual([ids.activeB]);
  });

  it("finds the org's own connection, case-insensitively", async () => {
    const found = await forOrg(prisma, ids.orgA, deps).connections.findRepo("github", "ACME/api");
    expect(found).toMatchObject({
      connectionId: ids.connA,
      externalRef: "acme/api",
      integration: { id: ids.activeA, externalAccountId: "1001" },
    });
  });

  it("never resolves another org's connection", async () => {
    const forB = await forOrg(prisma, ids.orgB, deps).connections.findRepo("github", "acme/api");
    expect(forB).toMatchObject({ connectionId: ids.connB, integration: { id: ids.activeB } });
    expect(
      await forOrg(prisma, ids.orgC, deps).connections.findRepo("github", "acme/api"),
    ).toBeNull();
  });

  it("still finds a repo whose name contains an underscore", async () => {
    // Guards the escaping: if Prisma ever escaped ILIKE input itself, this would double-escape.
    const found = await forOrg(prisma, ids.orgA, deps).connections.findRepo(
      "github",
      "ACME/my_service",
    );
    expect(found).toMatchObject({
      externalRef: "acme/my_service",
      integration: { id: ids.activeA },
    });
  });

  it("treats _ and % in the repo name as plain characters, not wildcards", async () => {
    const a = forOrg(prisma, ids.orgA, deps).connections;
    expect(await a.findRepo("github", "acme/a_i")).toBeNull();
    expect(await a.findRepo("github", "acme/%")).toBeNull();
    expect(await a.findRepo("github", "%")).toBeNull();
  });

  it("returns the oldest connection when the repo is in two projects", async () => {
    // Created after connA in its own statement, so its created_at is later.
    const project2 = await prisma.project.create({
      data: { orgId: ids.orgA, name: "a2", slug: "a2" },
    });
    await prisma.projectConnection.create({
      data: {
        orgId: ids.orgA,
        projectId: project2.id,
        integrationId: ids.activeA,
        externalRef: "acme/api",
      },
    });
    const found = await forOrg(prisma, ids.orgA, deps).connections.findRepo("github", "acme/api");
    expect(found?.connectionId).toBe(ids.connA);
  });

  it("pages through the org's connections in name order", async () => {
    const repo = forOrg(prisma, ids.orgA, deps).connections;
    const seen: Array<{ id: string; ref: string; integrationId: string }> = [];
    let after: string | undefined;
    for (let pages = 0; pages < 10; pages += 1) {
      const page = await repo.list("github", {
        limit: 2,
        ...(after === undefined ? {} : { after }),
      });
      expect(page.items.length).toBeLessThanOrEqual(2);
      for (const c of page.items) {
        seen.push({ id: c.connectionId, ref: c.externalRef, integrationId: c.integration.id });
      }
      if (page.nextAfter === null) break;
      after = page.nextAfter;
    }
    const refs = seen.map((c) => c.ref);
    expect(refs).toEqual([...refs].sort());
    expect(refs).toContain("acme/api");
    expect(refs).toContain("acme/my_service");
    // Only active integrations of org A: never org B's row, never the revoked integration's.
    expect(refs).not.toContain("acme/old");
    expect(seen.map((c) => c.id)).not.toContain(ids.connB);
    expect(new Set(seen.map((c) => c.integrationId))).toEqual(new Set([ids.activeA]));
  });

  it("returns an empty page when the cursor row was deleted", async () => {
    const gone = await prisma.projectConnection.create({
      data: {
        orgId: ids.orgA,
        projectId: ids.projectA,
        integrationId: ids.activeA,
        externalRef: "acme/zz-gone",
      },
    });
    await prisma.projectConnection.delete({ where: { id: gone.id } });
    expect(
      await forOrg(prisma, ids.orgA, deps).connections.list("github", { limit: 2, after: gone.id }),
    ).toEqual({ items: [], nextAfter: null });
  });

  it("ignores connections of a revoked integration", async () => {
    expect(
      await forOrg(prisma, ids.orgA, deps).connections.findRepo("github", "acme/old"),
    ).toBeNull();
  });
});

describe.skipIf(!url)("github install re-sync against Postgres", () => {
  const prisma = createPrisma(url ?? "");
  const run = randomUUID().slice(0, 8);
  const ids = {
    orgA: "",
    orgB: "",
    oldA: "",
    integrationB: "",
    projectA: "",
    projectB: "",
    connA: "",
    connB: "",
  };
  const deps = { master };

  beforeAll(async () => {
    const orgA = await prisma.organization.create({ data: { name: "A", slug: `ga-${run}` } });
    const orgB = await prisma.organization.create({ data: { name: "B", slug: `gb-${run}` } });
    const github = { provider: "github" as const, scopes: [] };
    // Org A's older installation and org B's own installation both connect acme/api.
    const oldA = await prisma.integration.create({
      data: { ...github, orgId: orgA.id, externalAccountId: "3001" },
    });
    const integrationB = await prisma.integration.create({
      data: { ...github, orgId: orgB.id, externalAccountId: "4001" },
    });
    const projectA = await prisma.project.create({
      data: { orgId: orgA.id, name: "acme/api", slug: "acme-api" },
    });
    const projectB = await prisma.project.create({
      data: { orgId: orgB.id, name: "acme/api", slug: "acme-api" },
    });
    const connA = await prisma.projectConnection.create({
      data: {
        orgId: orgA.id,
        projectId: projectA.id,
        integrationId: oldA.id,
        externalRef: "acme/api",
      },
    });
    const connB = await prisma.projectConnection.create({
      data: {
        orgId: orgB.id,
        projectId: projectB.id,
        integrationId: integrationB.id,
        externalRef: "acme/api",
      },
    });
    Object.assign(ids, {
      orgA: orgA.id,
      orgB: orgB.id,
      oldA: oldA.id,
      integrationB: integrationB.id,
      projectA: projectA.id,
      projectB: projectB.id,
      connA: connA.id,
      connB: connB.id,
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it(
    "a reinstall in org A takes over only org A's rows, inside the transaction",
    async () => {
      const result = await forOrg(prisma, ids.orgA, deps).githubInstalls.save({
        installationId: "3002",
        repos: ["acme/api"],
        audit: {
          actorId: "github-setup",
          action: "github.installation_linked",
          target: "github:installation:3002",
          outcome: "ok",
          traceId: `trace-${run}`,
          metadata: { repos: 1, setupAction: "install" },
        },
      });
      expect(result.added).toBe(1);
      expect(result.removed).toBe(1);

      // Org B: integration, project and connection untouched.
      const integrationB = await prisma.integration.findUniqueOrThrow({
        where: { id: ids.integrationB },
      });
      expect(integrationB.status).toBe("active");
      expect(integrationB.externalAccountId).toBe("4001");
      const projectsB = await prisma.project.findMany({ where: { orgId: ids.orgB } });
      expect(projectsB.map((p) => p.id)).toEqual([ids.projectB]);
      const connectionsB = await prisma.projectConnection.findMany({ where: { orgId: ids.orgB } });
      expect(connectionsB.map((c) => [c.id, c.integrationId, c.externalRef])).toEqual([
        [ids.connB, ids.integrationB, "acme/api"],
      ]);
      const integrationsB = await prisma.integration.findMany({ where: { orgId: ids.orgB } });
      expect(integrationsB.map((i) => i.id)).toEqual([ids.integrationB]);

      // Org A: the old installation lost its connection and is revoked; the new one holds acme/api.
      expect(await prisma.projectConnection.findUnique({ where: { id: ids.connA } })).toBeNull();
      const oldA = await prisma.integration.findUniqueOrThrow({ where: { id: ids.oldA } });
      expect(oldA.status).toBe("revoked");
      const connectionsA = await prisma.projectConnection.findMany({ where: { orgId: ids.orgA } });
      expect(connectionsA.map((c) => [c.integrationId, c.projectId, c.externalRef])).toEqual([
        [result.integrationId, ids.projectA, "acme/api"],
      ]);
      const newA = await prisma.integration.findUniqueOrThrow({
        where: { id: result.integrationId },
      });
      expect([newA.orgId, newA.status, newA.externalAccountId]).toEqual([
        ids.orgA,
        "active",
        "3002",
      ]);

      // The audit entry was written in org A only, with the sync counts.
      const entries = await prisma.auditEvent.findMany({ where: { traceId: `trace-${run}` } });
      expect(entries.map((e) => [e.orgId, e.action, e.metadata])).toEqual([
        [
          ids.orgA,
          "github.installation_linked",
          { repos: 1, setupAction: "install", added: 1, removed: 1 },
        ],
      ]);
    },
    SLOW_TEST_MS,
  );
});

describe.skipIf(!url)("vercel connection save against Postgres", () => {
  const prisma = createPrisma(url ?? "");
  const run = randomUUID().slice(0, 8);
  const ids = { orgA: "", orgB: "" };
  const deps = { master };
  const token1 = `vtok-first-${run}`;
  const token2 = `vtok-second-${run}`;
  const audit = { actorId: "user-1", traceId: `vtrace-${run}` };
  let integrationId = "";

  beforeAll(async () => {
    const orgA = await prisma.organization.create({ data: { name: "A", slug: `va-${run}` } });
    const orgB = await prisma.organization.create({ data: { name: "B", slug: `vb-${run}` } });
    Object.assign(ids, { orgA: orgA.id, orgB: orgB.id });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it(
    "save creates integration, sealed credential, projects and connections",
    async () => {
      const result = await forOrg(prisma, ids.orgA, deps).vercelConnects.save({
        teamId: "team_1",
        token: token1,
        projects: [
          { id: "prj_1", name: "web" },
          { id: "prj_2", name: "api" },
        ],
        audit,
      });
      integrationId = result.integrationId;
      expect([result.added, result.removed]).toEqual([2, 0]);
      const integration = await prisma.integration.findUniqueOrThrow({
        where: { id: integrationId },
      });
      expect([integration.orgId, integration.provider, integration.status]).toEqual([
        ids.orgA,
        "vercel",
        "active",
      ]);
      expect(integration.externalAccountId).toBe("team_1");
      const credentials = await prisma.credential.findMany({ where: { integrationId } });
      expect(credentials).toHaveLength(1);
      // Sealed: the stored bytes do not contain the token, and it decrypts through the repo.
      expect(Buffer.from(credentials[0]?.ciphertext ?? []).toString("utf8")).not.toContain(token1);
      const repos = forOrg(prisma, ids.orgA, deps);
      const credentialId = await repos.credentials.latestFor(integrationId);
      expect(credentialId).toBe(credentials[0]?.id);
      expect(await repos.credentials.reveal(credentialId ?? "", audit)).toBe(token1);
      const connections = await prisma.projectConnection.findMany({
        where: { integrationId },
        orderBy: { externalRef: "asc" },
      });
      expect(connections.map((c) => c.externalRef)).toEqual(["prj_1", "prj_2"]);
      const page = await repos.connections.list("vercel", { limit: 10 });
      expect(page.items.map((c) => [c.externalRef, c.projectName])).toEqual([
        ["prj_1", "web"],
        ["prj_2", "api"],
      ]);
    },
    SLOW_TEST_MS,
  );

  it(
    "reconnect replaces the credential and drops removed projects",
    async () => {
      const result = await forOrg(prisma, ids.orgA, deps).vercelConnects.save({
        teamId: "team_1",
        token: token2,
        projects: [
          { id: "prj_2", name: "api" },
          { id: "prj_3", name: "docs" },
        ],
        audit,
      });
      expect(result.integrationId).toBe(integrationId);
      expect([result.added, result.removed]).toEqual([1, 1]);
      expect(await prisma.credential.count({ where: { integrationId } })).toBe(1);
      const repos = forOrg(prisma, ids.orgA, deps);
      const credentialId = await repos.credentials.latestFor(integrationId);
      expect(await repos.credentials.reveal(credentialId ?? "", audit)).toBe(token2);
      const connections = await prisma.projectConnection.findMany({
        where: { integrationId },
        orderBy: { externalRef: "asc" },
      });
      expect(connections.map((c) => c.externalRef)).toEqual(["prj_2", "prj_3"]);
    },
    SLOW_TEST_MS,
  );

  it(
    "the audit metadata has counts and project ids, never the token",
    async () => {
      const entries = await prisma.auditEvent.findMany({
        where: { orgId: ids.orgA, action: "integration.connect" },
        orderBy: { createdAt: "asc" },
      });
      expect(entries).toHaveLength(2);
      expect(entries[0]?.metadata).toEqual({
        added: 2,
        removed: 0,
        renamed: 0,
        projectIds: ["prj_1", "prj_2"],
      });
      const text = JSON.stringify(entries);
      expect(entries[1]?.metadata).toEqual({
        added: 1,
        removed: 1,
        renamed: 0,
        projectIds: ["prj_2", "prj_3"],
      });
      expect(entries.map((e) => e.traceId)).toEqual([audit.traceId, audit.traceId]);
      expect(text).not.toContain(token1);
      expect(text).not.toContain(token2);
    },
    SLOW_TEST_MS,
  );

  it(
    "another org cannot see the connection",
    async () => {
      const repos = forOrg(prisma, ids.orgB, deps);
      expect(await repos.integrations.listActive("vercel")).toEqual([]);
      expect(await repos.connections.list("vercel", { limit: 10 })).toEqual({
        items: [],
        nextAfter: null,
      });
      expect(await repos.credentials.latestFor(integrationId)).toBeNull();
    },
    SLOW_TEST_MS,
  );

  it(
    "org B saving the same teamId gets its own integration and leaves org A untouched",
    async () => {
      const result = await forOrg(prisma, ids.orgB, deps).vercelConnects.save({
        teamId: "team_1",
        token: `vtok-b-${run}`,
        projects: [{ id: "prj_2", name: "api" }],
        audit: { actorId: "user-b", traceId: `vtrace-b-${run}` },
      });
      expect(result.integrationId).not.toBe(integrationId);
      const reposA = forOrg(prisma, ids.orgA, deps);
      const credentialId = await reposA.credentials.latestFor(integrationId);
      expect(await reposA.credentials.reveal(credentialId ?? "", audit)).toBe(token2);
      const connections = await prisma.projectConnection.findMany({
        where: { integrationId },
        orderBy: { externalRef: "asc" },
      });
      expect(connections.map((c) => c.externalRef)).toEqual(["prj_2", "prj_3"]);
    },
    SLOW_TEST_MS,
  );
  it(
    "a project renamed on Vercel gets its new name on reconnect, only in its own org",
    async () => {
      const reposA = forOrg(prisma, ids.orgA, deps);
      const result = await reposA.vercelConnects.save({
        teamId: "team_1",
        token: token2,
        projects: [
          { id: "prj_2", name: "api-v2" },
          { id: "prj_3", name: "docs" },
        ],
        audit,
      });
      expect([result.added, result.removed]).toEqual([0, 0]);
      const pageA = await reposA.connections.list("vercel", { limit: 10 });
      expect(pageA.items.map((c) => [c.externalRef, c.projectName])).toEqual([
        ["prj_2", "api-v2"],
        ["prj_3", "docs"],
      ]);
      const pageB = await forOrg(prisma, ids.orgB, deps).connections.list("vercel", { limit: 10 });
      expect(pageB.items.map((c) => [c.externalRef, c.projectName])).toEqual([["prj_2", "api"]]);
    },
    SLOW_TEST_MS,
  );
});

describe.skipIf(!url)("sentry connection save against Postgres", () => {
  const prisma = createPrisma(url ?? "");
  const run = randomUUID().slice(0, 8);
  const ids = { orgA: "", orgB: "" };
  const deps = { master };
  const token1 = `stok-first-${run}`;
  const token2 = `stok-second-${run}`;
  const audit = { actorId: "user-1", traceId: `strace-${run}` };
  let integrationId = "";

  beforeAll(async () => {
    const orgA = await prisma.organization.create({ data: { name: "A", slug: `sa-${run}` } });
    const orgB = await prisma.organization.create({ data: { name: "B", slug: `sb-${run}` } });
    Object.assign(ids, { orgA: orgA.id, orgB: orgB.id });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it(
    "save creates integration, sealed credential, projects and connections",
    async () => {
      const result = await forOrg(prisma, ids.orgA, deps).sentryConnects.save({
        region: "de",
        org: "acme",
        token: token1,
        scopes: [],
        projects: [
          { id: "101", slug: "web" },
          { id: "102", slug: "api" },
        ],
        audit,
      });
      integrationId = result.integrationId;
      expect([result.added, result.removed]).toEqual([2, 0]);
      const integration = await prisma.integration.findUniqueOrThrow({
        where: { id: integrationId },
      });
      expect([integration.provider, integration.externalAccountId, integration.status]).toEqual([
        "sentry",
        "de:acme",
        "active",
      ]);
      const repos = forOrg(prisma, ids.orgA, deps);
      const credentialId = await repos.credentials.latestFor(integrationId);
      expect(await repos.credentials.reveal(credentialId ?? "", audit)).toBe(token1);
      const page = await repos.connections.list("sentry", { limit: 10 });
      expect(page.items.map((c) => [c.externalRef, c.projectName])).toEqual([
        ["101", "web"],
        ["102", "api"],
      ]);
    },
    SLOW_TEST_MS,
  );

  it(
    "reconnect replaces the credential and drops removed projects",
    async () => {
      const result = await forOrg(prisma, ids.orgA, deps).sentryConnects.save({
        region: "de",
        org: "acme",
        token: token2,
        scopes: [],
        projects: [
          { id: "102", slug: "api" },
          { id: "103", slug: "docs" },
        ],
        audit,
      });
      expect(result.integrationId).toBe(integrationId);
      expect([result.added, result.removed]).toEqual([1, 1]);
      expect(await prisma.credential.count({ where: { integrationId } })).toBe(1);
      const connections = await prisma.projectConnection.findMany({
        where: { integrationId },
        orderBy: { externalRef: "asc" },
      });
      expect(connections.map((c) => c.externalRef)).toEqual(["102", "103"]);
    },
    SLOW_TEST_MS,
  );

  it(
    "the audit metadata has counts and project ids, never the token",
    async () => {
      const entries = await prisma.auditEvent.findMany({
        where: { orgId: ids.orgA, action: "integration.connect" },
        orderBy: { createdAt: "asc" },
      });
      expect(entries.map((e) => e.target)).toEqual(["sentry:de:acme", "sentry:de:acme"]);
      expect(entries[1]?.metadata).toEqual({
        added: 1,
        removed: 1,
        renamed: 0,
        projectIds: ["102", "103"],
      });
      const text = JSON.stringify(entries);
      expect(text).not.toContain(token1);
      expect(text).not.toContain(token2);
    },
    SLOW_TEST_MS,
  );

  it(
    "another org cannot see the connection",
    async () => {
      const repos = forOrg(prisma, ids.orgB, deps);
      expect(await repos.integrations.listActive("sentry")).toEqual([]);
      expect(await repos.credentials.latestFor(integrationId)).toBeNull();
    },
    SLOW_TEST_MS,
  );

  it(
    "Vercel and Sentry connections of one org don't touch each other",
    async () => {
      const repos = forOrg(prisma, ids.orgA, deps);
      await repos.vercelConnects.save({
        teamId: null,
        token: `vtok-${run}`,
        projects: [{ id: "prj_x", name: "x" }],
        audit,
      });
      const sentry = await repos.connections.list("sentry", { limit: 10 });
      expect(sentry.items.map((c) => c.externalRef)).toEqual(["102", "103"]);
      const vercel = await repos.connections.list("vercel", { limit: 10 });
      expect(vercel.items.map((c) => c.externalRef)).toEqual(["prj_x"]);
      const credentialId = await repos.credentials.latestFor(integrationId);
      expect(await repos.credentials.reveal(credentialId ?? "", audit)).toBe(token2);
    },
    SLOW_TEST_MS,
  );

  it(
    "a project renamed on Sentry gets its new name on reconnect, without a new connection",
    async () => {
      const repos = forOrg(prisma, ids.orgA, deps);
      const result = await repos.sentryConnects.save({
        region: "de",
        org: "acme",
        token: token2,
        scopes: [],
        projects: [
          { id: "102", slug: "api-v2" },
          { id: "103", slug: "docs" },
        ],
        audit,
      });
      expect([result.added, result.removed]).toEqual([0, 0]);
      const page = await repos.connections.list("sentry", { limit: 10 });
      expect(page.items.map((c) => [c.externalRef, c.projectName])).toEqual([
        ["102", "api-v2"],
        ["103", "docs"],
      ]);
    },
    SLOW_TEST_MS,
  );
});

describe.skipIf(!url)("identity lookup against Postgres", () => {
  const prisma = createPrisma(url ?? "");
  const run = randomUUID().slice(0, 8);
  const ids = { orgA: "", orgB: "", userA: "", userB: "" };
  const subjectA = `auth0|a-${run}`;
  const subjectB = `auth0|b-${run}`;

  beforeAll(async () => {
    const orgA = await prisma.organization.create({ data: { name: "A", slug: `ia-${run}` } });
    const orgB = await prisma.organization.create({ data: { name: "B", slug: `ib-${run}` } });
    const userA = await prisma.user.create({
      data: { email: `a-${run}@example.test`, authSubject: subjectA },
    });
    const userB = await prisma.user.create({
      data: { email: `b-${run}@example.test`, authSubject: subjectB },
    });
    await prisma.membership.create({ data: { orgId: orgA.id, userId: userA.id } });
    await prisma.membership.create({ data: { orgId: orgB.id, userId: userB.id } });
    Object.assign(ids, { orgA: orgA.id, orgB: orgB.id, userA: userA.id, userB: userB.id });
  }, SLOW_TEST_MS);

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it(
    "finds each subject's own user and org, and nothing for an unknown subject",
    async () => {
      const identity = createIdentityRepo(prisma);
      await expect(identity.findCaller(subjectA)).resolves.toEqual({
        userId: ids.userA,
        orgId: ids.orgA,
      });
      await expect(identity.findCaller(subjectB)).resolves.toEqual({
        userId: ids.userB,
        orgId: ids.orgB,
      });
      await expect(identity.findCaller(`auth0|nobody-${run}`)).resolves.toBeNull();
    },
    SLOW_TEST_MS,
  );

  it(
    "refuses a second user with the same subject",
    async () => {
      await expect(
        prisma.user.create({ data: { email: `dup-${run}@example.test`, authSubject: subjectA } }),
      ).rejects.toThrow();
    },
    SLOW_TEST_MS,
  );

  it(
    "records a client once and bumps last_seen_at on the next visit",
    async () => {
      const identity = createIdentityRepo(prisma);
      const clientId = `https://client-${run}.example.test/cimd.json`;
      await identity.recordClient(clientId);
      const first = await prisma.mcpClient.findUniqueOrThrow({ where: { clientId } });
      await identity.recordClient(clientId);
      const rows = await prisma.mcpClient.findMany({ where: { clientId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.lastSeenAt.getTime()).toBeGreaterThanOrEqual(first.lastSeenAt.getTime());
      expect(rows[0]?.firstSeenAt.getTime()).toBe(first.firstSeenAt.getTime());
    },
    SLOW_TEST_MS,
  );
});
