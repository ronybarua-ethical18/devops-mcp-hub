// Saves a Sentry connection for one org: integration (region and org), the sealed token, one project per allowed project.
// Re-running it replaces the token and re-syncs the project list; the audit entry is written in the same transaction.

import type { MasterKey } from "../crypto/envelope.js";
import type { TenantClient } from "../tenant/client.js";
import { saveProviderConnection } from "./provider-connects.js";

/** A Sentry project to allow: its numeric id and its slug. Defined here; @hub/db does not import @hub/integrations. */
export interface SentryProjectRef {
  id: string;
  slug: string;
}

export interface SentryConnectsRepo {
  /**
   * One transaction: integration (provider sentry, externalAccountId "<region>:<org>") active, old credentials
   * deleted, the token sealed as the new one, one Project + ProjectConnection per project (externalRef = numeric
   * id, name = slug), connections no longer listed removed, and the audit entry `integration.connect` written last.
   */
  save(input: {
    region: "us" | "de";
    org: string;
    token: string;
    scopes: string[];
    projects: SentryProjectRef[];
    audit: { actorId: string; traceId: string };
  }): Promise<{ integrationId: string; added: number; removed: number }>;
}

export function createSentryConnectsRepo(
  db: TenantClient,
  orgId: string,
  master: MasterKey,
): SentryConnectsRepo {
  return {
    async save({ region, org, token, scopes, projects, audit }) {
      const account = `${region}:${org}`;
      return db.$transaction(async (tx) =>
        saveProviderConnection(tx, orgId, master, {
          provider: "sentry",
          externalAccountId: account,
          scopes,
          token,
          // Slug from the numeric project id: stable across renames and never equal to a GitHub or Vercel slug.
          targets: projects.map(({ id, slug }) => ({
            externalRef: id,
            name: slug,
            slug: `sentry-${id}`,
          })),
          auditTarget: `sentry:${account}`,
          audit,
        }),
      );
    },
  };
}
