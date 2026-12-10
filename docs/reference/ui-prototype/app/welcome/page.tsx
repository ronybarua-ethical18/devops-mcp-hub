// First sign-in page: name the workspace and see the Workspace ID it gets, then the next setup steps.
// The "Create workspace" button stays disabled while the name has no letter or number.
"use client";

import Link from "next/link";
import { useState } from "react";
import { AuthHeader } from "@/components/auth-header";
import { buttonStyles } from "@/components/buttons";
import { workspaceIdFrom } from "@/lib/workspace-id";

const next = [
  { title: "Install the GitHub App", body: "Pick the repositories the hub may read." },
  { title: "Add Vercel and Sentry", body: "Paste a token; it's stored encrypted." },
  { title: "Connect your AI client", body: "Copy the MCP link into Claude or Cursor." },
];

export default function WelcomePage() {
  const [name, setName] = useState("Acme");
  const id = workspaceIdFrom(name);

  return (
    <div className="flex min-h-screen flex-col">
      <AuthHeader>
        <span className="text-muted">
          Signed in as <span className="font-mono">rony@example.com</span>
        </span>
        <Link href="/signed-out">Sign out</Link>
      </AuthHeader>
      <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-10 px-6 py-10 md:px-8">
        <div className="grid items-start gap-10 md:grid-cols-[1.1fr_1fr]">
          <div className="flex flex-col gap-4">
            <span className="font-mono text-xs tracking-[0.14em] text-muted uppercase">Step 1 of 2 · First sign-in</span>
            <h1 className="max-w-[14ch] font-display text-[40px] leading-[1.04] font-extrabold tracking-[-0.03em] md:text-[54px]">
              Welcome. Let&apos;s set up your <span className="text-accent-text">workspace.</span>
            </h1>
            <p className="max-w-[46ch] text-ink-soft">
              A workspace holds your connections, tool settings and approvals. Teammates you invite later join it.
            </p>
          </div>
          <form className="glass flex flex-col gap-5 rounded-[18px] p-7" onSubmit={(e) => e.preventDefault()}>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="ws-name" className="text-sm font-semibold">
                Workspace name
              </label>
              <input
                id="ws-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={60}
                autoComplete="organization"
                aria-describedby="ws-id"
                className="min-h-11 rounded-xl border border-control bg-surface px-3 text-[15px]"
              />
              <p className="text-[13px] text-muted">Usually your company or team. You can change it later.</p>
            </div>
            <div id="ws-id" className="flex flex-col gap-1 rounded-xl bg-rail px-4 py-3">
              <span className="font-mono text-xs tracking-[0.14em] text-muted uppercase">Workspace ID</span>
              <p className="font-mono break-all">{id || "—"}</p>
              {!id && (
                <p role="status" className="text-sm text-block">
                  Enter a name with at least one letter or number.
                </p>
              )}
            </div>
            {id ? (
              <Link href="/overview" className={`${buttonStyles.primary} w-full text-base`}>
                Create workspace →
              </Link>
            ) : (
              <button type="button" disabled className={`${buttonStyles.primary} w-full text-base`}>
                Create workspace →
              </button>
            )}
          </form>
        </div>
        <section className="flex flex-col gap-3">
          <span className="font-mono text-xs tracking-[0.14em] text-muted uppercase">Step 2 · after this</span>
          <ol className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
            {next.map((n, i) => (
              <li key={n.title} className="glass flex flex-col gap-1.5 rounded-[14px] p-5">
                <span className="font-display text-2xl font-extrabold text-accent-text">0{i + 1}</span>
                <h2 className="text-base font-semibold">{n.title}</h2>
                <p className="text-sm text-ink-soft">{n.body}</p>
              </li>
            ))}
          </ol>
        </section>
      </main>
    </div>
  );
}
