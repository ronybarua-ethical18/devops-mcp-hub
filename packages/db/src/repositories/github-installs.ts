// Saves a verified GitHub App installation for one org: integration, one project per repo, connections.
// Re-running it re-syncs: reactivates the integration, adds new repos, removes connections for repos that left,
// takes listed repos over from an older installation, and writes the audit entry in the same transaction.

import type { Prisma } from "../generated/client.js";
import type { TenantClient } from "../tenant/client.js";
import { createAuditRepo, type AuditEventInput } from "./audit.js";

/** The audit entry of a save; the repo adds the org and `added`/`removed` to the metadata. */
export type GithubInstallAudit = Omit<AuditEventInput, "metadata"> & {
  metadata?: Prisma.InputJsonObject;
};

export interface GithubInstallsRepo {
  /**
   * Re-syncs one installation: integration active, one project + connection per repo, stale connections removed.
   * A listed repo still connected through another github integration of the org (an older installation of the
   * same account) loses that connection, and that integration is revoked once it has no connections left.
   * `removed` counts both kinds of deleted connection.
   * The audit entry is written last, inside the same transaction: if it fails, nothing of the save is kept.
   */
  save(input: {
    installationId: string;
    repos: string[] /* "owner/repo" */;
    audit: GithubInstallAudit;
  }): Promise<{
    integrationId: string;
    added: number;
    removed: number;
  }>;
}

/** Project slug for a repo full name: lowercase, every run of other characters becomes one dash. */
export function projectSlug(fullName: string): string {
  return fullName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function createGithubInstallsRepo(db: TenantClient, orgId: string): GithubInstallsRepo {
  return {
    async save({ installationId, repos, audit }) {
      // The types require orgId on create; the tenant client checks it equals the scope. Only `tx` is used inside: the transaction handle of the tenant client, never the raw client.
      return db.$transaction(async (tx) => {
        // The tenant client has no upsert, so find, then update or create.
        const existing = await tx.integration.findFirst({
          where: { provider: "github", externalAccountId: installationId },
          select: { id: true },
        });
        let integrationId: string;
        if (existing === null) {
          const created = await tx.integration.create({
            data: {
              orgId,
              provider: "github",
              externalAccountId: installationId,
              status: "active",
              scopes: [],
            },
            select: { id: true },
          });
          integrationId = created.id;
        } else {
          integrationId = existing.id;
          await tx.integration.update({ where: { id: integrationId }, data: { status: "active" } });
        }

        const connections = await tx.projectConnection.findMany({
          where: { integrationId },
          select: { id: true, externalRef: true },
        });
        // GitHub names are case-insensitive; the first spelling listed wins.
        const wanted = new Map<string, string>();
        for (const repo of repos)
          if (!wanted.has(repo.toLowerCase())) wanted.set(repo.toLowerCase(), repo);
        const connected = new Set(connections.map((c) => c.externalRef.toLowerCase()));

        // A repo belongs to one GitHub account, and an App has one installation per account: a listed repo
        // still connected through another github integration is a leftover of an older installation.
        const others = await tx.integration.findMany({
          where: { provider: "github", id: { not: integrationId } },
          select: { id: true },
        });
        let displaced = 0;
        if (others.length > 0) {
          const otherConnections = await tx.projectConnection.findMany({
            where: { integrationId: { in: others.map((i) => i.id) } },
            select: { id: true, externalRef: true, integrationId: true },
          });
          const moved = otherConnections.filter((c) => wanted.has(c.externalRef.toLowerCase()));
          if (moved.length > 0) {
            await tx.projectConnection.deleteMany({
              where: { id: { in: moved.map((c) => c.id) } },
            });
            const movedIds = new Set(moved.map((c) => c.id));
            const touched = new Set(moved.map((c) => c.integrationId));
            const emptied = [...touched].filter(
              (id) => !otherConnections.some((c) => c.integrationId === id && !movedIds.has(c.id)),
            );
            if (emptied.length > 0) {
              await tx.integration.updateMany({
                where: { id: { in: emptied } },
                data: { status: "revoked" },
              });
            }
            displaced = moved.length;
          }
        }

        let added = 0;
        for (const [key, repo] of wanted) {
          if (connected.has(key)) continue;
          const slug = projectSlug(repo);
          const project =
            (await tx.project.findFirst({ where: { slug }, select: { id: true } })) ??
            (await tx.project.create({ data: { orgId, name: repo, slug }, select: { id: true } }));
          await tx.projectConnection.create({
            data: { orgId, projectId: project.id, integrationId, externalRef: repo },
          });
          added += 1;
        }

        const staleIds = connections
          .filter((c) => !wanted.has(c.externalRef.toLowerCase()))
          .map((c) => c.id);
        if (staleIds.length > 0) {
          await tx.projectConnection.deleteMany({ where: { id: { in: staleIds } } });
        }
        const removed = staleIds.length + displaced;
        // Same transaction as the writes above: a failed audit insert rolls the whole save back.
        await createAuditRepo(tx, orgId).append({
          ...audit,
          metadata: { ...audit.metadata, added, removed },
        });
        return { integrationId, added, removed };
      });
    },
  };
}
