// Checks the prototype's demo data that screens rely on: Sentry's failed connection test
// (shown on Connections and Overview) and the result size of every tool call on Activity.
import { test } from "node:test";
import assert from "node:assert/strict";
import { connections, toolCalls } from "../lib/mock-data.ts";

test("Sentry shows its last failed test with a trace", () => {
  const sentry = connections.find((c) => c.provider === "Sentry");
  assert.equal(
    sentry?.lastError?.message,
    "Sentry rejected the token 4 minutes ago. Nothing was changed. Replace the token to reconnect.",
  );
  assert.equal(sentry?.lastError?.traceId, "tr_e81c02");
  assert.equal(sentry?.lastError?.at, "4 minutes ago");
});

test("only Sentry has a last error", () => {
  const others = connections.filter((c) => c.provider !== "Sentry");
  assert.equal(others.length, 3);
  for (const c of others) assert.equal(c.lastError, undefined, c.provider);
});

test("every tool call has a result size", () => {
  for (const c of toolCalls) assert.ok(c.size.length > 0, c.tool);
});

test("a blocked call has no result size", () => {
  const blocked = toolCalls.find((c) => c.tool === "postgres_read_query");
  assert.equal(blocked?.size, "—");
});
