// Checks the mock server actions every write control calls: they validate input and answer in the
// screens' words, never claim to have stored anything, and never hand a pasted token back.
import { describe, expect, it } from "vitest";
import { WORKSPACE_ID_PROBLEM } from "@hub/core/workspace-id";
import {
  approveProposal,
  askAssistant,
  createWorkspace,
  rejectProposal,
  saveReleaseRule,
  saveSettings,
  setToolEnabled,
  testAndSaveConnection,
} from "@/lib/actions";

describe("approvals", () => {
  it("approve and reject say what happened, in the prototype's words", async () => {
    expect(await approveProposal("ap_1")).toEqual({
      ok: true,
      message: "Approved (demo only: no issue was created).",
    });
    expect(await rejectProposal("ap_1")).toEqual({
      ok: true,
      message: "Rejected. Nothing was sent to GitHub.",
    });
  });
});

describe("saves", () => {
  it("refuses a release pattern without {sha}", async () => {
    expect(
      await saveReleaseRule("my-shop-web", { kind: "pattern", pattern: "{project}@" }),
    ).toEqual({ ok: false, message: "The pattern needs {sha}." });
  });

  it("refuses a workspace name with no letter or number", async () => {
    expect(await createWorkspace("!!!")).toEqual({ ok: false, message: WORKSPACE_ID_PROBLEM });
    expect(await createWorkspace("Acme Corp")).toMatchObject({
      ok: true,
      workspaceId: "acme-corp",
    });
  });

  it("does not claim to have stored anything", async () => {
    const results = [
      await setToolEnabled("github_list_repos", false),
      await saveSettings(new FormData()),
      await saveReleaseRule("my-shop-web", { kind: "sha" }),
    ];
    for (const r of results)
      expect(r).toEqual({ ok: true, message: "Demo only: nothing was saved." });
  });
});

describe("connections", () => {
  it("never returns the token it was given", async () => {
    const form = new FormData();
    form.set("token", "sntrys_SECRET123");
    const result = await testAndSaveConnection("sentry", form);
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toContain("SECRET123");
  });

  it("asks for a token even when the other fields are filled", async () => {
    const form = new FormData();
    form.set("organization", "acme");
    form.set("projects", "my-shop-web");
    form.set("token", "  ");
    expect(await testAndSaveConnection("sentry", form)).toEqual({
      ok: false,
      message: "Paste a token first.",
    });
    const postgres = new FormData();
    postgres.set("host", "db.example.com");
    expect((await testAndSaveConnection("postgres", postgres)).ok).toBe(false);
  });

  it("asks for a token when none was pasted", async () => {
    expect(await testAndSaveConnection("vercel", new FormData())).toEqual({
      ok: false,
      message: "Paste a token first.",
    });
  });
});

describe("assistant", () => {
  it("answers with the demo investigation", async () => {
    const result = await askAssistant("Why is production throwing errors since the last deploy?");
    expect(result.ok && result.demo.toolSteps).toHaveLength(4);
  });
});
