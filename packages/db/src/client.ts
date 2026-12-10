// Creates the raw database client that talks to Postgres, with transaction limits and pool settings that survive a
// cold, distant Neon database, plus a startup warm-up. Only the server's startup code should use it; the rest uses forOrg().

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/client.js";

/**
 * Prisma's defaults (wait 2 s to start a transaction, 5 s to finish it) are too short for a hosted database:
 * opening a fresh Neon connection alone can take 4 s, and the GitHub install save then failed with P2028.
 */
export const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 15_000 } as const;

/**
 * pg closes idle connections after 10 s by default, so a request after a short pause paid for a new TLS connection
 * (about 2 s to a distant Neon region), sometimes twice per request (auth gate, then provider lookup). Claude Code
 * gives its first request 5 s, and it timed out. Idle connections are kept for 5 minutes (about when Neon suspends
 * an idle compute anyway), with TCP keepalive so a NAT in between doesn't drop them silently.
 */
export const POOL_OPTIONS = { idleTimeoutMillis: 300_000, keepAlive: true } as const;

/** Create the raw client. Keep it inside the server's composition root; use `forOrg` for queries. */
export function createPrisma(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl, ...POOL_OPTIONS }),
    transactionOptions: TRANSACTION_OPTIONS,
  });
}

/**
 * Opens one pooled connection at startup, so the first request doesn't pay for it. Never throws: a database that is
 * down must not stop the server from starting. `onFailure` gets the error's code or class name only, because a
 * driver message can quote the connection string. Resolves true when the query succeeded.
 */
export async function warmUp(
  prisma: { $queryRaw: (query: TemplateStringsArray) => Promise<unknown> },
  onFailure: (code: string) => void,
): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    onFailure(typeof code === "string" ? code : error instanceof Error ? error.name : typeof error);
    return false;
  }
}
