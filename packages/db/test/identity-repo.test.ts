// Tests for the identity repository: finding a caller by Auth0 subject and recording MCP clients, with a fake client.
// Proves the lookup reads only ids, refuses users without an org, and never matches on anything but the subject.

import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../src/generated/client.js";
import { createIdentityRepo } from "../src/repositories/identity.js";

/** Fake raw client: `user.findUnique` returns `user`; `mcpClient.upsert` records its args. */
function fakePrisma(user: unknown) {
  const findUnique = vi.fn(async (_args: unknown) => user);
  const upsert = vi.fn(async (_args: unknown) => ({}));
  const prisma = { user: { findUnique }, mcpClient: { upsert } } as unknown as PrismaClient;
  return { prisma, findUnique, upsert };
}

describe("identity repository", () => {
  it("returns the user and their org for a known subject", async () => {
    const { prisma, findUnique } = fakePrisma({ id: "u1", memberships: [{ orgId: "o1" }] });
    await expect(createIdentityRepo(prisma).findCaller("auth0|abc")).resolves.toEqual({
      userId: "u1",
      orgId: "o1",
    });
    // Only the subject is matched, and only ids are read: no email, no name, no other org's rows.
    expect(findUnique).toHaveBeenCalledWith({
      where: { authSubject: "auth0|abc" },
      select: { id: true, memberships: { select: { orgId: true } } },
    });
  });

  it("returns null for an unknown subject", async () => {
    const { prisma } = fakePrisma(null);
    await expect(createIdentityRepo(prisma).findCaller("auth0|nobody")).resolves.toBeNull();
  });

  it("returns null for a user without a membership", async () => {
    const { prisma } = fakePrisma({ id: "u1", memberships: [] });
    await expect(createIdentityRepo(prisma).findCaller("auth0|abc")).resolves.toBeNull();
  });

  it("records a new client and bumps last_seen_at for a known one", async () => {
    const { prisma, upsert } = fakePrisma(null);
    const clientId = "https://claude.ai/oauth/client.json";
    await createIdentityRepo(prisma).recordClient(clientId);
    expect(upsert).toHaveBeenCalledWith({
      where: { clientId },
      create: { clientId },
      update: { lastSeenAt: expect.any(Date) },
    });
  });
});
