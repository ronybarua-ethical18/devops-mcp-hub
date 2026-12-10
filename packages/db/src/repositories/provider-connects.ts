// The provider-neutral part of saving a connection: integration, sealed token, project rows, connections, audit.
// Vercel and Sentry call it with their own account id, project slugs and audit target; it runs inside their transaction.

import { randomUUID } from "node:crypto";
import { sealSecret, type MasterKey } from "../crypto/envelope.js";
import type { TenantClient } from "../tenant/client.js";
import type { ProviderName } from "./integrations.js";
import { createAuditRepo } from "./audit.js";

/** One provider resource to allow: its provider id, the hub project name and the hub project slug. */
export interface ConnectTarget {
  externalRef: string;
  name: string;
  slug: string;
}

export interface ConnectInput {
  provider: ProviderName;
  externalAccountId: string | null;
  scopes: string[];
  token: string;
  targets: ConnectTarget[];
  /** The audit entry's target, e.g. `vercel:team_1` or `sentry:de:acme`. */
  auditTarget: string;
  audit: { actorId: string; traceId: string };
}

export interface ConnectResult {
  integrationId: string;
  added: number;
  removed: number;
}

/** The models the save touches, on the tenant transaction handle (never the raw client). */
type Tx = Pick<
  TenantClient,
  "integration" | "credential" | "projectConnection" | "project" | "auditEvent"
>;

/**
 * Integration (provider, externalAccountId) made active, old credentials deleted, the token sealed as the new one,
 * one Project + ProjectConnection per target, connections no longer listed removed, and the audit entry
 * `integration.connect` written last. Call it inside the caller's transaction.
 */
export async function saveProviderConnection(
  tx: Tx,
  orgId: string,
  master: MasterKey,
  input: ConnectInput,
): Promise<ConnectResult> {
  const { provider, externalAccountId } = input;
  const existing = await tx.integration.findFirst({
    where: { provider, externalAccountId },
    select: { id: true },
  });
  let integrationId: string;
  if (existing === null) {
    const created = await tx.integration.create({
      data: { orgId, provider, externalAccountId, status: "active", scopes: input.scopes },
      select: { id: true },
    });
    integrationId = created.id;
  } else {
    integrationId = existing.id;
    await tx.integration.update({
      where: { id: integrationId },
      data: { status: "active", scopes: input.scopes },
    });
  }

  // The new token replaces every older one of this integration.
  await tx.credential.deleteMany({ where: { integrationId } });
  // The id is generated first because it is part of the AAD that binds the blob to its row.
  const credentialId = randomUUID();
  const sealed = sealSecret(input.token, `${orgId}:${credentialId}`, master);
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
    select: { id: true, externalRef: true, projectId: true },
  });
  // Project names in a second plain query: the tenant client refuses relation selects.
  const names =
    connections.length === 0
      ? new Map<string, string>()
      : new Map(
          (
            await tx.project.findMany({
              where: { id: { in: [...new Set(connections.map((c) => c.projectId))] } },
              select: { id: true, name: true },
            })
          ).map((p) => [p.id, p.name]),
        );
  const wanted = new Map<string, ConnectTarget>();
  for (const target of input.targets)
    if (!wanted.has(target.externalRef)) wanted.set(target.externalRef, target);
  const connected = new Map(connections.map((c) => [c.externalRef, c]));

  let added = 0;
  const renamed: string[] = [];
  for (const [externalRef, { name, slug }] of wanted) {
    const current = connected.get(externalRef);
    if (current !== undefined) {
      // Keyed by the provider's stable id: a project renamed there gets its new name here (#43).
      if (names.get(current.projectId) !== name) {
        await tx.project.update({ where: { id: current.projectId }, data: { name } });
        renamed.push(externalRef);
      }
      continue;
    }
    const project =
      (await tx.project.findFirst({ where: { slug }, select: { id: true } })) ??
      (await tx.project.create({ data: { orgId, name, slug }, select: { id: true } }));
    await tx.projectConnection.create({
      data: { orgId, projectId: project.id, integrationId, externalRef },
    });
    added += 1;
  }

  const staleIds = connections.filter((c) => !wanted.has(c.externalRef)).map((c) => c.id);
  if (staleIds.length > 0) {
    await tx.projectConnection.deleteMany({ where: { id: { in: staleIds } } });
  }
  const removed = staleIds.length;

  // Same transaction as the writes above: a failed audit insert rolls the whole save back.
  // Counts and project ids only (no names); the token never goes into the log.
  await createAuditRepo(tx, orgId).append({
    actorId: input.audit.actorId,
    action: "integration.connect",
    target: input.auditTarget,
    outcome: "ok",
    traceId: input.audit.traceId,
    metadata: { added, removed, renamed: renamed.length, projectIds: [...wanted.keys()] },
  });
  return { integrationId, added, removed };
}
