// First sign-in form: type the workspace name, see its Workspace ID live, and create the workspace.
// The button stays disabled while the ID is empty; the result of creating it shows in a status line.
"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { WORKSPACE_ID_PROBLEM, workspaceIdFrom } from "@hub/core/workspace-id";
import { createWorkspace } from "@/lib/actions";
import { buttonStyles } from "./buttons";

export function WelcomeForm() {
  const router = useRouter();
  const [name, setName] = useState("Acme");
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  const id = workspaceIdFrom(name);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      const result = await createWorkspace(name);
      if (result.ok) router.push("/overview");
      else setMessage(result.message);
    });
  }

  return (
    <form className="glass flex flex-col gap-5 rounded-[18px] p-7" onSubmit={submit}>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="ws-name" className="text-sm font-semibold">
          Workspace name
        </label>
        <input
          id="ws-name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setMessage("");
          }}
          maxLength={60}
          autoComplete="organization"
          aria-describedby="ws-id"
          className="min-h-11 rounded-xl border border-control bg-surface px-3 text-[15px]"
        />
        <p className="text-[13px] text-muted">
          Usually your company or team. You can change it later.
        </p>
      </div>
      <div id="ws-id" className="flex flex-col gap-1 rounded-xl bg-rail px-4 py-3">
        <span className="font-mono text-xs tracking-[0.14em] text-muted uppercase">
          Workspace ID
        </span>
        <p className="font-mono break-all">{id || "—"}</p>
        <p role="status" className="text-sm text-block empty:hidden">
          {id ? message : WORKSPACE_ID_PROBLEM}
        </p>
      </div>
      <button
        type="submit"
        disabled={!id || pending}
        className={`${buttonStyles.primary} w-full text-base`}
      >
        Create workspace →
      </button>
    </form>
  );
}
