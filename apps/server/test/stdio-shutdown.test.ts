// Tests for the stdio shutdown sequence: close the MCP connection, disconnect Prisma, exit, exactly once.
// They pin that a stuck disconnect can't keep the process alive, so a local client never leaves a lingering server.

import { describe, expect, it, vi } from "vitest";
import { createStdioShutdown } from "../src/mcp/stdio.js";

function deps(overrides: { close?: () => Promise<void>; disconnect?: () => Promise<void> } = {}) {
  const order: string[] = [];
  const exit = vi.fn<(code: number) => void>();
  const exited = new Promise<number>((resolve) => {
    exit.mockImplementation((code: number) => resolve(code));
  });
  return {
    order,
    exited: () => exited,
    exit,
    onerror: vi.fn(),
    close: vi.fn(
      overrides.close ??
        (async () => {
          order.push("close");
        }),
    ),
    disconnect: vi.fn(
      overrides.disconnect ??
        (async () => {
          order.push("disconnect");
        }),
    ),
  };
}

describe("createStdioShutdown", () => {
  it("closes the connection, then disconnects Prisma, then exits 0", async () => {
    const d = deps();
    createStdioShutdown({ ...d, timeoutMs: 1000 })();
    expect(await d.exited()).toBe(0);
    expect(d.order).toEqual(["close", "disconnect"]);
  });

  it("runs once when stdin end and a signal both fire", async () => {
    const d = deps();
    const stop = createStdioShutdown({ ...d, timeoutMs: 1000 });
    stop();
    stop();
    await d.exited();
    expect(d.close).toHaveBeenCalledTimes(1);
    expect(d.disconnect).toHaveBeenCalledTimes(1);
    expect(d.exit).toHaveBeenCalledTimes(1);
  });

  it("still exits 0 when the Prisma disconnect never finishes", async () => {
    const d = deps({ disconnect: () => new Promise<void>(() => undefined) });
    const started = Date.now();
    createStdioShutdown({ ...d, timeoutMs: 50 })();
    expect(await d.exited()).toBe(0);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("reports a failing close and exits 1", async () => {
    const boom = new Error("transport broke");
    const d = deps({ close: () => Promise.reject(boom) });
    createStdioShutdown({ ...d, timeoutMs: 1000 })();
    expect(await d.exited()).toBe(1);
    expect(d.onerror).toHaveBeenCalledWith(boom);
  });
});
