// Writes entries to the audit log, the permanent record of who did what.
// It can only add entries, on purpose; other repos reuse it on their transaction handle to audit atomically.

import type { Prisma } from "../generated/client.js";
import type { TenantClient } from "../tenant/client.js";

export interface AuditEventInput {
  actorId: string;
  action: string;
  target: string;
  outcome: string;
  traceId: string;
  metadata?: Prisma.InputJsonValue;
}

/** Append-only by construction: the only operation is `append`. A DB trigger backs this up. */
export interface AuditRepo {
  append(event: AuditEventInput): Promise<void>;
}

/**
 * Only the audit model of a tenant client. A tenant client's interactive-transaction handle fits too, so a repo can
 * write its audit entry inside its own transaction with the same rules.
 */
export type AuditClient = Pick<TenantClient, "auditEvent">;

export function createAuditRepo(db: AuditClient, orgId: string): AuditRepo {
  return {
    async append({ metadata, ...event }) {
      await db.auditEvent.create({
        data: { orgId, ...event, ...(metadata === undefined ? {} : { metadata }) },
      });
    },
  };
}
