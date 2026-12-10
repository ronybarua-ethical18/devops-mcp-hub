// Saves a Vercel connection for one org: integration, the sealed team token, and one project per allowed project.
// Re-running it replaces the token and re-syncs the project list; the audit entry is written in the same transaction.

import { randomUUID } from "node:crypto";
import { sealSecret, type MasterKey } from "../crypto/envelope.js";
import type { TenantClient } from "../tenant/client.js";
import { createAuditRepo } from "./audit.js";

/** A Vercel project to allow: its `prj_...` id and its name. Defined here; @hub/db does not import @hub/integrations. */
export interface VercelProject {
  id: string;
  name: string;
}

export interface VercelConnectsRepo {
  /**
   * One transaction: integration (provider vercel, externalAccountId = teamId) active, old credentials of it
   * deleted, the token sealed as the new one, one Project + ProjectConnection per project (externalRef = prj id),
   * connections for projects no longer listed removed, and the audit entry `integration.connect` written last.
   */
  save(input: {
    teamId: string | null;
    token: string;
    projects: VercelProject[];
    audit: { actorId: string; traceId: string };
  }): Promise<{ integrationId: string; added: number; removed: number }>;
}

export function createVercelConnectsRepo(
  db: TenantClient,
  orgId: string,
  master: MasterKey,
): VercelConnectsRepo {
  return {
    async save({ teamId, token, projects, audit }) {
      // Only `tx` is used inside: the transaction handle of the tenant client, never the raw client.
      return db.$transaction(async (tx) => {
        const existing = await tx.integration.findFirst({
          where: { provider: "vercel", externalAccountId: teamId },
          select: { id: true },
        });
        let integrationId: string;
        if (existing === null) {
          const created = await tx.integration.create({
            data: {
              orgId,
              provider: "vercel",
              externalAccountId: teamId,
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

        // The new token replaces every older one of this integration.
        await tx.credential.deleteMany({ where: { integrationId } });
        // The id is generated first because it is part of the AAD that binds the blob to its row.
        const credentialId = randomUUID();
        const sealed = sealSecret(token, `${orgId}:${credentialId}`, master);
        await tx.credential.create({
          data: {
            id: credentialId,
            orgId,
            integrationId,
            ciphertext: new Uint8Array(sealed.ciphertext),
            iv: new Uint8Array(sealed.iv),
            wrappedDek: new Uint8Array(sealed.wrappedDek),
            keyVersion: sealed.keyVersion,
          },
        });

        const connections = await tx.projectConnection.findMany({
          where: { integrationId },
          select: { id: true, externalRef: true },
        });
        const wanted = new Map<string, VercelProject>();
        for (const project of projects)
          if (!wanted.has(project.id)) wanted.set(project.id, project);
        const connected = new Set(connections.map((c) => c.externalRef));

        let added = 0;
        for (const [id, { name }] of wanted) {
          if (connected.has(id)) continue;
          // The slug comes from the Vercel project id: unique per project and stable across renames, so it
          // never matches a GitHub project (slug of "owner/repo") or another Vercel project with a similar name.
          const slug = `vercel-${id.toLowerCase()}`;
          const project =
            (await tx.project.findFirst({ where: { slug }, select: { id: true } })) ??
            (await tx.project.create({ data: { orgId, name, slug }, select: { id: true } }));
          await tx.projectConnection.create({
            data: { orgId, projectId: project.id, integrationId, externalRef: id },
          });
          added += 1;
        }

        const staleIds = connections.filter((c) => !wanted.has(c.externalRef)).map((c) => c.id);
        if (staleIds.length > 0) {
          await tx.projectConnection.deleteMany({ where: { id: { in: staleIds } } });
        }
        const removed = staleIds.length;

        // Same transaction as the writes above: a failed audit insert rolls the whole save back.
        // Counts and project ids only; the token never goes into the log.
        await createAuditRepo(tx, orgId).append({
          actorId: audit.actorId,
          action: "integration.connect",
          target: `vercel:${teamId ?? "personal"}`,
          outcome: "ok",
          traceId: audit.traceId,
          metadata: { added, removed, projectIds: [...wanted.keys()] },
        });
        return { integrationId, added, removed };
      });
    },
  };
}
