// Finds who a verified token belongs to (Auth0 subject → user and org) and records which MCP clients connect.
// It runs before the tenant is known, so it reads only the caller's own ids; it is deliberately not part of forOrg.

import type { PrismaClient } from "../generated/client.js";

/** The caller a token maps to. One org per user in the MVP (memberships.user_id is unique). */
export interface CallerIdentity {
  userId: string;
  orgId: string;
}

export interface IdentityRepo {
  /** The user with this Auth0 subject and their one org, or null (no user, or no membership). */
  findCaller(authSubject: string): Promise<CallerIdentity | null>;
  /** Insert the client on first sight, otherwise bump last_seen_at. */
  recordClient(clientId: string): Promise<void>;
}

/** Takes the raw client: users and mcp_clients are global tables, and no org is known yet. */
export function createIdentityRepo(prisma: PrismaClient): IdentityRepo {
  return {
    async findCaller(authSubject) {
      const user = await prisma.user.findUnique({
        where: { authSubject },
        select: { id: true, memberships: { select: { orgId: true } } },
      });
      const orgId = user?.memberships[0]?.orgId;
      if (user === null || user === undefined || orgId === undefined) return null;
      return { userId: user.id, orgId };
    },
    async recordClient(clientId) {
      await prisma.mcpClient.upsert({
        where: { clientId },
        create: { clientId },
        update: { lastSeenAt: new Date() },
      });
    },
  };
}
