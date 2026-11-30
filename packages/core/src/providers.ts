// Which providers an org has connected: the distinct providers of its active integrations.
// The MCP server shows an org only the tools of these providers; revoked or broken integrations do not count.

import type { IntegrationsRepo, ProviderName } from "@hub/db";

/**
 * The same "connected" test the GitHub service applies before it answers not_connected,
 * so a tool shown to an org never fails just because its provider is missing.
 */
export async function listConnectedProviders(
  integrations: Pick<IntegrationsRepo, "listActive">,
): Promise<ReadonlySet<ProviderName>> {
  const active = await integrations.listActive();
  return new Set(active.map((integration) => integration.provider));
}
