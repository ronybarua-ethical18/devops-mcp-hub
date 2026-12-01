// Serves the hub's tools over stdio for a local client, as one fixed caller (the dev caller; stdio carries no token).
// The SDK keeps one server for the whole connection, so the visible providers are looked up once, when it opens.

import type { RateLimiter } from "@hub/core";
import { createHubServer, type HubDefinitions, type LogError, type ToolContext } from "@hub/mcp";
import type { Transport } from "@modelcontextprotocol/server";
import { serveStdio, type StdioServerHandle } from "@modelcontextprotocol/server/stdio";
import type { Caller } from "./auth.js";
import { isClientRejection } from "./http.js";

export interface StdioDeps {
  definitions: HubDefinitions<ToolContext>;
  /** The fixed caller for this process (env.DEV_AUTH). Nothing the client sends can change it. */
  caller: Caller;
  contextFor: (caller: Caller) => ToolContext;
  /** Providers whose tools the caller's org may see; hub_* tools are always shown. Rejecting fails the opening. */
  providersFor: (caller: Caller) => Promise<ReadonlySet<string>>;
  limiter: RateLimiter;
  logError: LogError;
  /** A request the SDK refused because the client got something wrong (warn level, as on /mcp). */
  logRejected: (error: Error) => void;
  /** Tests pass one end of InMemoryTransport.createLinkedPair(); the default is this process's stdin/stdout. */
  transport?: Transport;
}

/** Spec 2026-07-28 only: a 2025-era initialize is refused, as on /mcp. */
export function serveHubStdio(deps: StdioDeps): StdioServerHandle {
  const {
    definitions,
    caller,
    contextFor,
    providersFor,
    limiter,
    logError,
    logRejected,
    transport,
  } = deps;
  return serveStdio(
    async () =>
      createHubServer({
        definitions,
        context: contextFor(caller),
        logError,
        rateLimit: { limiter, scope: caller.orgId },
        providers: await providersFor(caller),
      }),
    {
      legacy: "reject",
      // Client mistakes are warnings; everything else is a server failure and stays at error level, as on /mcp.
      onerror: (error) => {
        if (isClientRejection(error)) logRejected(error);
        else logError(error, { tool: "mcp_transport" });
      },
      ...(transport !== undefined && { transport }),
    },
  );
}

export interface StdioShutdownDeps {
  /** Closes the MCP connection (the handle from serveHubStdio). */
  close: () => Promise<void>;
  /** Releases what would keep the process alive, e.g. prisma.$disconnect(). */
  disconnect: () => Promise<void>;
  exit: (code: number) => void;
  onerror: (error: unknown) => void;
  /** Longest wait for close + disconnect; then the process exits anyway. */
  timeoutMs: number;
}

/**
 * The stop function for stdio mode: runs once, however many triggers fire (stdin end, a signal, a broken stdout).
 * Bounded, so an unreachable database can't keep a server the client already left running for minutes.
 */
export function createStdioShutdown(deps: StdioShutdownDeps): () => void {
  const { close, disconnect, exit, onerror, timeoutMs } = deps;
  let stopping = false;
  return () => {
    if (stopping) return;
    stopping = true;
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    });
    const cleanup = close().then(() => disconnect());
    void Promise.race([cleanup, deadline]).then(
      () => {
        clearTimeout(timer);
        exit(0);
      },
      (error: unknown) => {
        clearTimeout(timer);
        onerror(error);
        exit(1);
      },
    );
  };
}
