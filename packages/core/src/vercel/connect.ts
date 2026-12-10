// Connects Vercel for one org: checks the token by reading every named project, then saves them in one go.
// Nothing is saved unless every project resolves; ids and names come from Vercel, never from the input.

import type { VercelConnectsRepo, VercelProject } from "@hub/db";
import { VercelError, type VercelClient } from "@hub/integrations";
import { fromAdapterError, HINTS, VercelReadError } from "./errors.js";
import { isProjectId, isProjectName } from "./input.js";

export const MAX_CONNECT_PROJECTS = 50;

export interface ConnectVercelDeps {
  vercel: VercelClient;
  /** Saves integration, sealed token, projects and the audit entry in one transaction. */
  connects: VercelConnectsRepo;
}

export async function connectVercel(
  deps: ConnectVercelDeps,
  input: {
    token: string;
    teamId: string | null;
    projects: string[];
    actor: { actorId: string; traceId: string };
  },
): Promise<{ projects: number; added: number; removed: number }> {
  if (input.projects.length < 1 || input.projects.length > MAX_CONNECT_PROJECTS) {
    throw new VercelReadError("invalid_input", HINTS.connect_projects);
  }
  const auth = { token: input.token, teamId: input.teamId };
  // Keyed by Vercel's id, so an id and a name of the same project are saved once.
  const resolved = new Map<string, VercelProject>();
  for (const ref of input.projects) {
    const project = await deps.vercel.getProject(auth, ref).catch((error: unknown) => {
      // A malformed name is rejected by the adapter before any request: also "no such project".
      if (
        error instanceof VercelError &&
        (error.kind === "not_found" || error.kind === "invalid_input")
      ) {
        throw new VercelReadError("not_found", HINTS.connect_project_not_found);
      }
      return fromAdapterError(error);
    });
    // The stored name is later returned as trusted output: only Vercel's own name form is accepted.
    if (!isProjectId(project.id) || !isProjectName(project.name)) {
      throw new VercelReadError("upstream", HINTS.flaky);
    }
    if (!resolved.has(project.id)) resolved.set(project.id, { id: project.id, name: project.name });
  }
  const projects = [...resolved.values()];
  const saved = await deps.connects.save({
    teamId: input.teamId,
    token: input.token,
    projects,
    audit: input.actor,
  });
  return { projects: projects.length, added: saved.added, removed: saved.removed };
}
