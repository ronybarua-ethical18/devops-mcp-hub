// Server actions behind every control that changes something. In this part they are mock: they check
// their input and answer in the screens' words, but store nothing, and drop any pasted token unread.
"use server";

import { patternProblem, type ReleaseRule } from "@hub/core/release-rule";
import { WORKSPACE_ID_PROBLEM, workspaceIdFrom } from "@hub/core/workspace-id";
import type { AssistantDemo, ProviderSlug } from "@/lib/types";
import { assistant } from "@/lib/data/mock";
import type { ActionResult } from "./result";

const DEMO_SAVE: ActionResult = { ok: true, message: "Demo only: nothing was saved." };

export async function approveProposal(id: string): Promise<ActionResult> {
  void id;
  return { ok: true, message: "Approved (demo only: no issue was created)." };
}

export async function rejectProposal(id: string): Promise<ActionResult> {
  void id;
  return { ok: true, message: "Rejected. Nothing was sent to GitHub." };
}

export async function setToolEnabled(tool: string, enabled: boolean): Promise<ActionResult> {
  void tool;
  void enabled;
  return DEMO_SAVE;
}

export async function saveSettings(formData: FormData): Promise<ActionResult> {
  void formData;
  return DEMO_SAVE;
}

export async function saveReleaseRule(project: string, rule: ReleaseRule): Promise<ActionResult> {
  void project;
  if (rule.kind === "pattern") {
    const problem = patternProblem(rule.pattern);
    if (problem) return { ok: false, message: problem };
  }
  return DEMO_SAVE;
}

/** Checks that a token was pasted, then drops it: it is never stored, logged or returned. */
export async function testAndSaveConnection(
  provider: ProviderSlug,
  formData: FormData,
): Promise<ActionResult> {
  const secret = formData.get(provider === "postgres" ? "password" : "token");
  if (typeof secret !== "string" || secret.trim() === "") {
    const what = provider === "postgres" ? "the password" : "a token";
    return { ok: false, message: `Paste ${what} first.` };
  }
  return DEMO_SAVE;
}

export async function createWorkspace(
  name: string,
): Promise<{ ok: true; message: string; workspaceId: string } | { ok: false; message: string }> {
  const workspaceId = workspaceIdFrom(name);
  if (workspaceId === "") return { ok: false, message: WORKSPACE_ID_PROBLEM };
  return { ok: true, message: "Demo only: nothing was saved.", workspaceId };
}

export async function askAssistant(
  question: string,
): Promise<{ ok: true; demo: AssistantDemo } | { ok: false; message: string }> {
  if (question.trim() === "") return { ok: false, message: "Type a question first." };
  return { ok: true, demo: assistant };
}
