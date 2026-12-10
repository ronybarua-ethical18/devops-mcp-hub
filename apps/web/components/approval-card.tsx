// One pending approval: what the AI wants to do, the exact text it will send, and approve/reject.
// High-risk cards glow coral and need a fresh sign-in; low-risk cards get an amber border, no glow.
"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { approveProposal, rejectProposal } from "@/lib/actions";
import { traceHref } from "@/lib/trace-href";
import type { ActionResult } from "@/lib/actions/result";
import type { PendingApproval } from "@/lib/types";
import { Badge } from "./badge";
import { Button } from "./buttons";
import { CheckIcon } from "./icons";
import { StepUpDialog } from "./step-up-dialog";

export function ApprovalCard({ approval }: { approval: PendingApproval }) {
  const [message, setMessage] = useState<string | null>(null);
  const [stepUp, setStepUp] = useState(false);
  const [pending, startTransition] = useTransition();
  const statusRef = useRef<HTMLParagraphElement>(null);

  // The decision replaces the buttons, so move keyboard focus to the result instead of losing it.
  useEffect(() => {
    if (message !== null && !stepUp) statusRef.current?.focus();
  }, [message, stepUp]);

  function decide(action: (id: string) => Promise<ActionResult>) {
    startTransition(async () => setMessage((await action(approval.id)).message));
  }

  async function approveAfterSignIn() {
    setMessage((await approveProposal(approval.id)).message);
  }
  const high = approval.risk === "high";

  return (
    <article
      className={`glass flex flex-col gap-4 rounded-[14px] p-[22px] ${
        high ? "border-block-border shadow-glow-block" : "border-wait-border"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3 className="font-display text-lg font-semibold">{approval.action}</h3>
          <p className="text-sm text-muted">
            Requested by {approval.requestedBy} for {approval.requestedFor} at{" "}
            {approval.requestedAt}. Expires at {approval.expiresAt}.{" "}
            <Link href={traceHref(approval.traceId)}>See trace {approval.traceId}</Link>
          </p>
        </div>
        <Badge tone={high ? "blocked" : "neutral"}>{approval.riskLabel}</Badge>
      </div>

      {approval.warning && (
        <p className="rounded-lg border border-block-border bg-block-bg px-3.5 py-3 text-sm text-block-ink">
          {approval.warning}
        </p>
      )}

      <div className="flex flex-col gap-2">
        {!high && (
          <span className="text-[13px] font-medium text-ink-soft">
            Exact text that will be sent to GitHub
          </span>
        )}
        <div className="overflow-hidden rounded-lg border border-line-soft">
          <div className="border-b border-line-soft bg-rail px-3.5 py-3 font-semibold">
            {approval.issueTitle}
          </div>
          <pre className="p-3.5 font-mono text-[13px] leading-relaxed break-words whitespace-pre-wrap">
            {approval.issueBody}
          </pre>
        </div>
      </div>

      {approval.checks && (
        <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {approval.checks.map((check) => (
            <li key={check} className="flex items-center gap-1.5">
              <CheckIcon size={16} />
              {check}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-3.5">
        <p className="max-w-[52ch] text-[13px] text-muted">
          {high ? (
            "High-risk actions need a fresh sign-in and can only be approved here, not inside an AI client."
          ) : (
            <>
              Fingerprint <span className="font-mono">{approval.fingerprint}</span>. If the text
              changes, this approval is cancelled.
            </>
          )}
        </p>

        {message === null && (
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" disabled={pending} onClick={() => decide(rejectProposal)}>
              Reject
            </Button>
            <Button
              variant="primary"
              disabled={pending}
              onClick={() => (high ? setStepUp(true) : decide(approveProposal))}
            >
              {high ? "Sign in again to approve" : "Approve and create issue"}
            </Button>
          </div>
        )}
        <p ref={statusRef} tabIndex={-1} role="status" className="text-sm font-medium empty:hidden">
          {message}
        </p>
      </div>
      {stepUp && (
        <StepUpDialog
          approval={approval}
          onClose={() => setStepUp(false)}
          onApproved={approveAfterSignIn}
        />
      )}
    </article>
  );
}
