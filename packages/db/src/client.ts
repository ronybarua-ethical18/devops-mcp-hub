// Creates the raw database client that talks to Postgres, with transaction limits that survive a cold Neon connection.
// Only the server's startup code should use it directly; everything else goes through forOrg().

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/client.js";

/**
 * Prisma's defaults (wait 2 s to start a transaction, 5 s to finish it) are too short for a hosted database:
 * opening a fresh Neon connection alone can take 4 s, and the GitHub install save then failed with P2028.
 */
export const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 15_000 } as const;

/** Create the raw client. Keep it inside the server's composition root; use `forOrg` for queries. */
export function createPrisma(databaseUrl: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
    transactionOptions: TRANSACTION_OPTIONS,
  });
}
