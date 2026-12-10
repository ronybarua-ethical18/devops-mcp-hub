// Saves a Vercel connection for one org: integration, the sealed team token, and one project per allowed project.
// Re-running it replaces the token and re-syncs the project list; the audit entry is written in the same transaction.

import type { MasterKey } from "../crypto/envelope.js";
import type { TenantClient } from "../tenant/client.js";
import { saveProviderConnection } from "./provider-connects.js";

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
      return db.$transaction(async (tx) =>
        saveProviderConnection(tx, orgId, master, {
          provider: "vercel",
          externalAccountId: teamId,
          scopes: [],
          token,
          // The slug comes from the Vercel project id: unique per project and stable across renames, so it
          // never matches a GitHub project (slug of "owner/repo") or another Vercel project with a similar name.
          targets: projects.map(({ id, name }) => ({
            externalRef: id,
            name,
            slug: `vercel-${id.toLowerCase()}`,
          })),
          auditTarget: `vercel:${teamId ?? "personal"}`,
          audit,
        }),
      );
    },
  };
}
