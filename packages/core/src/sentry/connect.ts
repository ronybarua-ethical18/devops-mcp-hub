// Connects Sentry for one org: checks the token by reading every named project, then saves them in one go.
// Nothing is saved unless every project resolves; ids and slugs come from Sentry, never from the input.

import type { SentryConnectsRepo, SentryProjectRef } from "@hub/db";
import { SentryError, type SentryClient, type SentryRegion } from "@hub/integrations";
import { fromAdapterError, HINTS, SentryReadError } from "./errors.js";
import { NUMERIC_ID, SLUG } from "./input.js";

export const MAX_CONNECT_SENTRY_PROJECTS = 50;

export interface ConnectSentryDeps {
  sentry: SentryClient;
  /** Saves integration, sealed token, projects and the audit entry in one transaction. */
  connects: SentryConnectsRepo;
}

export async function connectSentry(
  deps: ConnectSentryDeps,
  input: {
    token: string;
    region: SentryRegion;
    org: string;
    projects: string[];
    actor: { actorId: string; traceId: string };
  },
): Promise<{ projects: number; added: number; removed: number }> {
  if ((input.region !== "us" && input.region !== "de") || !SLUG.test(input.org)) {
    throw new SentryReadError("invalid_input", HINTS.connect_org);
  }
  if (input.projects.length < 1 || input.projects.length > MAX_CONNECT_SENTRY_PROJECTS) {
    throw new SentryReadError("invalid_input", HINTS.connect_projects);
  }
  const auth = { token: input.token, region: input.region, org: input.org };
  // Keyed by Sentry's id, so a slug listed twice is saved once.
  const resolved = new Map<string, SentryProjectRef>();
  for (const slug of input.projects) {
    const project = await deps.sentry.getProject(auth, slug).catch((error: unknown) => {
      // A malformed slug is rejected by the adapter before any request: also "no such project".
      if (
        error instanceof SentryError &&
        (error.kind === "not_found" || error.kind === "invalid_input")
      ) {
        throw new SentryReadError("not_found", HINTS.connect_project_not_found);
      }
      return fromAdapterError(error);
    });
    // The stored slug is later returned as trusted output: only Sentry's own forms are accepted.
    if (!NUMERIC_ID.test(project.id) || !SLUG.test(project.slug)) {
      throw new SentryReadError("upstream", HINTS.flaky);
    }
    if (!resolved.has(project.id)) resolved.set(project.id, { id: project.id, slug: project.slug });
  }
  const projects = [...resolved.values()];
  const saved = await deps.connects.save({
    region: input.region,
    org: input.org,
    token: input.token,
    // Sentry has no documented way to read a token's scopes (ADR 0009); none are recorded.
    scopes: [],
    projects,
    audit: input.actor,
  });
  return { projects: projects.length, added: saved.added, removed: saved.removed };
}
