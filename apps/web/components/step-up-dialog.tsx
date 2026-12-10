// "Confirm it's you" dialog for high-risk approvals: a fresh sign-in is needed before the approval counts.
// A native modal <dialog> (focus trap, Escape to close, focus returns to the button that opened it).
"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { traceHref } from "@/lib/trace-href";
import type { PendingApproval } from "@/lib/types";
import { Button } from "./buttons";

export function StepUpDialog({
  approval,
  onClose,
  onApproved,
}: {
  approval: PendingApproval;
  onClose: () => void;
  onApproved: () => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const doneRef = useRef<HTMLHeadingElement>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  // The confirmation replaces the dialog's content, so focus moves to its heading and is read out.
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  async function confirm() {
    await onApproved();
    setDone(true);
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="stepup-title"
      onClose={onClose}
      className="glass m-auto w-[min(520px,calc(100vw-32px))] rounded-[18px] border-block-border p-7 text-ink shadow-glow-block backdrop:bg-fog/70 backdrop:backdrop-blur-sm"
    >
      {done ? (
        <div className="flex flex-col gap-3">
          <span className="font-mono text-xs tracking-[0.14em] text-muted uppercase">
            Signed in again
          </span>
          <h2
            ref={doneRef}
            tabIndex={-1}
            id="stepup-title"
            className="font-display text-[30px] font-bold"
          >
            Approved.
          </h2>
          <p className="text-ink-soft">
            Demo only: no issue was created. In the real hub you&apos;ll see it in Activity under
            trace <span className="font-mono">{approval.traceId}</span>.
          </p>
          <Button variant="primary" className="self-start" onClick={() => ref.current?.close()}>
            Back to approvals
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <span className="font-mono text-xs tracking-[0.14em] text-block uppercase">
              High-risk approval
            </span>
            <h2 id="stepup-title" className="font-display text-[30px] font-bold">
              Confirm it&apos;s you
            </h2>
            <p className="text-ink-soft">
              To approve this, sign in again. You&apos;ll come straight back here and the action
              runs right after.
            </p>
          </div>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-xl bg-rail px-4 py-3 text-sm">
            <dt className="text-muted">Action</dt>
            <dd>{approval.action}</dd>
            <dt className="text-muted">Title</dt>
            <dd className="break-words">{approval.issueTitle}</dd>
            <dt className="text-muted">Expires</dt>
            <dd>{approval.expiresAt}</dd>
            <dt className="text-muted">Trace</dt>
            <dd>
              <Link href={traceHref(approval.traceId)} className="font-mono">
                {approval.traceId}
              </Link>
            </dd>
          </dl>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => ref.current?.close()}>Cancel</Button>
            <Button variant="primary" onClick={confirm}>
              Continue to sign in
            </Button>
          </div>
        </div>
      )}
    </dialog>
  );
}
