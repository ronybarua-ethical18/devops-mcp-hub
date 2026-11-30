// Tests for listConnectedProviders: an org's providers are the distinct providers of its active integrations.
// The repo fake stands in for forOrg's integrations repo, which already drops revoked and broken integrations.

import type { ActiveIntegration, ProviderName } from "@hub/db";
import { describe, expect, it, vi } from "vitest";
import { listConnectedProviders } from "../src/providers.js";

function integrations(providers: ProviderName[]) {
  const rows: ActiveIntegration[] = providers.map((provider, i) => ({
    id: `i${i}`,
    provider,
    externalAccountId: null,
  }));
  return { listActive: vi.fn(async () => rows) };
}

describe("listConnectedProviders", () => {
  it("returns each provider once", async () => {
    const repo = integrations(["github", "github", "vercel"]);
    await expect(listConnectedProviders(repo)).resolves.toEqual(new Set(["github", "vercel"]));
  });

  it("is empty when the org has no active integration", async () => {
    await expect(listConnectedProviders(integrations([]))).resolves.toEqual(new Set());
  });

  it("asks for every provider in one query", async () => {
    const repo = integrations(["github"]);
    await listConnectedProviders(repo);
    expect(repo.listActive).toHaveBeenCalledTimes(1);
    expect(repo.listActive).toHaveBeenCalledWith();
  });
});
