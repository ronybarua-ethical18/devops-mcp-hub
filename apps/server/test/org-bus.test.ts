// Tests for the per-org event bus behind subscriptions/listen: an event published for one org reaches only
// listeners that subscribed while serving that org, and nothing can subscribe or publish without an org.

import type { ServerEvent } from "@modelcontextprotocol/server";
import { describe, expect, it, vi } from "vitest";
import { createOrgEventBus } from "../src/mcp/org-bus.js";

const tools: ServerEvent = { kind: "tools_list_changed" };

describe("createOrgEventBus", () => {
  it("delivers an org's events only to that org's listeners", () => {
    const bus = createOrgEventBus();
    const a = vi.fn();
    const b = vi.fn();
    bus.runAs("org-a", () => bus.subscribe(a));
    bus.runAs("org-b", () => bus.subscribe(b));

    bus.publishTo("org-a", tools);
    expect(a).toHaveBeenCalledWith(tools);
    expect(b).not.toHaveBeenCalled();
  });

  it("refuses to subscribe outside an org", () => {
    const bus = createOrgEventBus();
    expect(() => bus.subscribe(vi.fn())).toThrow(/org/);
  });

  it("refuses an untargeted publish", () => {
    const bus = createOrgEventBus();
    const a = vi.fn();
    bus.runAs("org-a", () => bus.subscribe(a));
    expect(() => bus.publish(tools)).toThrow(/publishTo/);
    expect(a).not.toHaveBeenCalled();
  });

  it("unsubscribe stops delivery and can be called twice", () => {
    const bus = createOrgEventBus();
    const a = vi.fn();
    const unsubscribe = bus.runAs("org-a", () => bus.subscribe(a));
    unsubscribe();
    unsubscribe();
    bus.publishTo("org-a", tools);
    expect(a).not.toHaveBeenCalled();
  });

  it("a throwing listener is reported and does not stop the others", () => {
    const onerror = vi.fn();
    const bus = createOrgEventBus(onerror);
    const boom = new Error("listener broke");
    const second = vi.fn();
    bus.runAs("org-a", () => {
      bus.subscribe(() => {
        throw boom;
      });
      bus.subscribe(second);
    });
    bus.publishTo("org-a", tools);
    expect(second).toHaveBeenCalledWith(tools);
    expect(onerror).toHaveBeenCalledWith(boom);
  });
});
