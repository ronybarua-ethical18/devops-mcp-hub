// Checks the data layer screens read from: Sentry's failed connection test, tool-call sizes,
// provider lookup by URL slug, and which trace Activity shows for a given (or missing) id.
import { describe, expect, it } from "vitest";
import {
  PROVIDER_SLUGS,
  getConnection,
  getTrace,
  listConnections,
  listToolCalls,
} from "@/lib/data";

describe("connections", () => {
  it("Sentry shows its last failed test with a trace", async () => {
    const sentry = (await listConnections()).find((c) => c.provider === "Sentry");
    expect(sentry?.lastError).toEqual({
      message:
        "Sentry rejected the token 4 minutes ago. Nothing was changed. Replace the token to reconnect.",
      traceId: "tr_e81c02",
      at: "4 minutes ago",
    });
  });

  it("only Sentry has a last error", async () => {
    const others = (await listConnections()).filter((c) => c.provider !== "Sentry");
    expect(others).toHaveLength(3);
    for (const c of others) expect(c.lastError, c.provider).toBeUndefined();
  });

  it("finds a provider by its URL slug, and nothing for an unknown one", async () => {
    expect(PROVIDER_SLUGS).toEqual(["github", "vercel", "sentry", "postgres"]);
    expect((await getConnection("sentry"))?.releaseRule).toEqual({
      kind: "prefix",
      prefix: "my-shop-web@",
    });
    expect((await getConnection("postgres"))?.provider).toBe("PostgreSQL");
    expect(await getConnection("nope")).toBeNull();
  });
});

describe("tool calls", () => {
  it("every tool call has a result size", async () => {
    for (const c of await listToolCalls()) expect(c.size.length, c.tool).toBeGreaterThan(0);
  });

  it("a blocked call has no result size", async () => {
    const blocked = (await listToolCalls()).find((c) => c.tool === "postgres_read_query");
    expect(blocked?.size).toBe("—");
  });
});

describe("getTrace", () => {
  it("shows the newest trace when none is chosen", async () => {
    expect((await getTrace(undefined))?.id).toBe("tr_5c19e2");
  });

  it("returns nothing for an unknown or empty id", async () => {
    expect(await getTrace("tr_unknown")).toBeNull();
    expect(await getTrace("")).toBeNull();
  });
});
