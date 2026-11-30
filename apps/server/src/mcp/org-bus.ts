// The change-event bus behind subscriptions/listen, split by org: a listen stream hears only its own org's events.
// The SDK's default bus would send one org's toolsListChanged to every tenant's open stream.

import { AsyncLocalStorage } from "node:async_hooks";
import type { ServerEvent, ServerEventBus } from "@modelcontextprotocol/server";

type Listener = (event: ServerEvent) => void;

export interface OrgEventBus extends ServerEventBus {
  /** Runs fn with orgId in scope; a listen stream opened inside it is that org's. The /mcp route wraps each request in it. */
  runAs<T>(orgId: string, fn: () => T): T;
  /** Delivers event to the open listen streams of orgId only. */
  publishTo(orgId: string, event: ServerEvent): void;
}

/** In memory, one per process (like the rate limiter); several instances would need shared pub/sub behind this interface. */
export function createOrgEventBus(onerror?: (error: Error) => void): OrgEventBus {
  const scope = new AsyncLocalStorage<string>();
  const listeners = new Map<string, Set<Listener>>();

  return {
    runAs: (orgId, fn) => scope.run(orgId, fn),

    // The SDK calls this synchronously while serving a listen request, so the request's org is in scope.
    subscribe(listener) {
      const orgId = scope.getStore();
      if (orgId === undefined) {
        throw new Error("subscriptions/listen reached the event bus without an org in scope");
      }
      const set = listeners.get(orgId) ?? new Set<Listener>();
      listeners.set(orgId, set);
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0 && listeners.get(orgId) === set) listeners.delete(orgId);
      };
    },

    // The SDK's notify sugar publishes to everyone; the hub never does, so this path fails loudly.
    publish() {
      throw new Error("Untargeted publish would reach every org: use publishTo(orgId, event)");
    },

    publishTo(orgId, event) {
      // A copy: a listener that unsubscribes during dispatch must not skip its neighbour.
      for (const listener of [...(listeners.get(orgId) ?? [])]) {
        try {
          listener(event);
        } catch (error) {
          onerror?.(error instanceof Error ? error : new Error(String(error)));
        }
      }
    },
  };
}
