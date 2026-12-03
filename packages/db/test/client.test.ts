// Tests for createPrisma: the raw client is built with transaction limits long enough for a cold hosted database.
// PrismaClient is replaced by a fake that records its options, so no database is needed.

import { describe, expect, it, vi } from "vitest";

const seen: unknown[] = [];
vi.mock("../src/generated/client.js", () => ({
  PrismaClient: class {
    constructor(options: unknown) {
      seen.push(options);
    }
  },
}));

const { createPrisma, TRANSACTION_OPTIONS } = await import("../src/client.js");

describe("createPrisma", () => {
  it("waits longer than Prisma's 2 s default to start a transaction", () => {
    createPrisma("postgresql://user:pw@localhost:5432/db");
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ transactionOptions: { maxWait: 10_000, timeout: 15_000 } });
    expect(TRANSACTION_OPTIONS.maxWait).toBeGreaterThan(2_000);
  });
});
