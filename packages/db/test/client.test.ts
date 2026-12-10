// Tests for createPrisma and warmUp: limits and pool settings that survive a cold, distant hosted database.
// PrismaClient and the pg adapter are replaced by fakes that record their options, so no database is needed.

import { describe, expect, it, vi } from "vitest";

const seen: unknown[] = [];
const adapterConfigs: unknown[] = [];
vi.mock("../src/generated/client.js", () => ({
  PrismaClient: class {
    constructor(options: unknown) {
      seen.push(options);
    }
  },
}));
vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: class {
    constructor(config: unknown) {
      adapterConfigs.push(config);
    }
  },
}));

const { createPrisma, POOL_OPTIONS, TRANSACTION_OPTIONS, warmUp } =
  await import("../src/client.js");

describe("createPrisma", () => {
  it("waits longer than Prisma's 2 s default to start a transaction", () => {
    createPrisma("postgresql://user:pw@localhost:5432/db");
    expect(seen.at(-1)).toMatchObject({ transactionOptions: { maxWait: 10_000, timeout: 15_000 } });
    expect(TRANSACTION_OPTIONS.maxWait).toBeGreaterThan(2_000);
  });

  it("keeps idle connections for minutes, not pg's 10 s default, with TCP keepalive", () => {
    createPrisma("postgresql://user:pw@localhost:5432/db");
    expect(adapterConfigs.at(-1)).toMatchObject({
      connectionString: "postgresql://user:pw@localhost:5432/db",
      idleTimeoutMillis: 300_000,
      keepAlive: true,
    });
    expect(POOL_OPTIONS.idleTimeoutMillis).toBeGreaterThan(10_000);
  });
});

describe("warmUp", () => {
  it("runs one query and reports success", async () => {
    const queryRaw = vi.fn().mockResolvedValue([{ "?column?": 1 }]);
    const onFailure = vi.fn();
    await expect(warmUp({ $queryRaw: queryRaw }, onFailure)).resolves.toBe(true);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("never throws, and reports only the error's code or name, never its message", async () => {
    const error = Object.assign(new Error("connect to postgresql://user:secretpw@host failed"), {
      code: "ECONNREFUSED",
    });
    const onFailure = vi.fn();
    await expect(warmUp({ $queryRaw: vi.fn().mockRejectedValue(error) }, onFailure)).resolves.toBe(
      false,
    );
    expect(onFailure).toHaveBeenCalledWith("ECONNREFUSED");
    expect(JSON.stringify(onFailure.mock.calls)).not.toContain("secretpw");
  });

  it("falls back to the error's class name when it has no code", async () => {
    const onFailure = vi.fn();
    await warmUp({ $queryRaw: vi.fn().mockRejectedValue(new TypeError("boom")) }, onFailure);
    expect(onFailure).toHaveBeenCalledWith("TypeError");
  });
});
