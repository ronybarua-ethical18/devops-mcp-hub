// Assistant screen: ask about production; shows the tools used, the answer, a proposal to approve and evidence.
// A dashed "Mockup state" switch shows the other states too: empty, working (streaming) and error.
"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge, UntrustedChip } from "@/components/badge";
import { Button, ButtonLink, buttonStyles } from "@/components/buttons";
import { assistant, project } from "@/lib/mock-data";

/** Renders code; lines starting with "-" or "+" get diff colors (plus the sign, so color is not the only cue). */
function CodeBlock({ code }: { code: string }) {
  return (
    <pre className="overflow-x-auto rounded-lg bg-code p-3 font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap text-code-text">
      {code.split("\n").map((line, i) => (
        <span
          key={i}
          className={`block ${line.startsWith("-") ? "text-diff-del" : line.startsWith("+") ? "text-diff-add" : ""}`}
        >
          {line}
        </span>
      ))}
    </pre>
  );
}

type View = "answer" | "empty" | "working" | "error";

const VIEWS: { id: View; label: string }[] = [
  { id: "answer", label: "Answer" },
  { id: "empty", label: "Empty" },
  { id: "working", label: "Working" },
  { id: "error", label: "Error" },
];

function ToolList({ steps, running }: { steps: typeof assistant.toolSteps; running?: string }) {
  return (
    <ol className="overflow-hidden rounded-xl border border-line-soft text-sm">
      {steps.map((step) => (
        <li key={step.tool} className="flex flex-wrap gap-x-3 gap-y-1 border-b border-line-soft px-3.5 py-2.5 last:border-b-0">
          <span className="flex-[0_0_210px] font-mono text-[13px] font-medium">{step.tool}</span>
          <span className="flex-[1_1_200px] text-ink-soft">{step.result}</span>
          <span className="font-mono text-[13px] text-muted">{step.duration}</span>
        </li>
      ))}
      {running && (
        <li className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-accent-tint px-3.5 py-2.5">
          <span className="flex-[0_0_210px] font-mono text-[13px] font-medium">{running}</span>
          <span className="flex-[1_1_200px] font-medium text-accent-text">Running…</span>
        </li>
      )}
    </ol>
  );
}

function Question() {
  return (
    <p className="max-w-[80%] self-end rounded-[18px_18px_4px_18px] bg-bubble px-4 py-3 text-ink">{assistant.question}</p>
  );
}

function EmptyState() {
  return (
    <div className="glass flex flex-col items-center gap-5 rounded-[14px] px-6 py-14 text-center">
      <h2 className="font-display text-[32px] leading-tight font-extrabold">What&apos;s going on in production?</h2>
      <p className="max-w-[56ch] text-ink-soft">
        The assistant reads Vercel, Sentry, GitHub and Postgres through the hub. It never sees your keys, and any
        change it proposes waits for your approval.
      </p>
      <div className="grid w-full max-w-[860px] grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3 text-left">
        {assistant.suggestions.map((s) => (
          <button key={s} type="button" className="glass min-h-11 rounded-xl p-4 text-left font-semibold hover:bg-rail">
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}

function WorkingState() {
  return (
    <>
      <Question />
      <div className="flex flex-col gap-2">
        <span className="font-mono text-xs tracking-[0.12em] text-muted uppercase">Working</span>
        <ToolList steps={assistant.toolSteps.slice(0, 2)} running={assistant.toolSteps[2]?.tool ?? "sentry_get_issue"} />
      </div>
      <p className="max-w-[62ch] text-ink-soft">
        Since deploy <span className="font-mono">dpl_7Hq2</span> went live, requests to{" "}
        <span className="font-mono">/api/orders</span> have been failing. Checking the top Sentry issue
        <span aria-hidden="true" className="ml-0.5 inline-block h-4 w-2 translate-y-0.5 bg-accent-line" />
      </p>
    </>
  );
}

function ErrorState() {
  return (
    <>
      <Question />
      <ToolList steps={assistant.toolSteps.slice(0, 2)} />
      <div
        role="alert"
        className="flex flex-col gap-2.5 rounded-[14px] border border-block-border bg-block-bg px-[18px] py-4"
      >
        <p className="font-semibold text-block-ink">The assistant&apos;s model stopped responding.</p>
        <p className="text-sm text-block-ink">
          The language model didn&apos;t answer within 30 seconds. Your question and the 2 tool results are kept, and
          nothing was changed. Try again, or ask the same thing from Claude with your MCP link.
        </p>
        <p className="text-[13px] text-muted">
          Trace{" "}
          <Link href="/activity" className="font-mono">
            tr_6d1e70
          </Link>
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary">Try again</Button>
          <ButtonLink href="/connections" variant="secondary">
            Copy MCP link
          </ButtonLink>
        </div>
      </div>
    </>
  );
}

export default function AssistantPage() {
  const [view, setView] = useState<View>("answer");

  return (
    <div className="flex flex-wrap items-start gap-6">
      <section aria-label="Conversation" className="flex min-w-0 flex-[2_1_520px] flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-[38px] leading-[1.05] font-bold tracking-[-0.02em]">Assistant</h1>
            <p className="mt-1 text-muted">
              Ask about {project.name}. The assistant uses the same tools as Claude, through the hub.
            </p>
          </div>
          <div
            role="group"
            aria-label="Mockup state"
            className="flex flex-wrap items-center gap-1.5 rounded-full border border-dashed border-control p-1.5"
          >
            <span className="px-2 font-mono text-xs tracking-[0.12em] text-muted uppercase">Mockup state</span>
            {VIEWS.map((v) => (
              <button
                key={v.id}
                type="button"
                aria-pressed={view === v.id}
                onClick={() => setView(v.id)}
                className={`${buttonStyles[view === v.id ? "primary" : "secondary"]} min-h-9! px-3.5! text-[13px]`}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>

        {view === "empty" && <EmptyState />}
        {view === "working" && <WorkingState />}
        {view === "error" && <ErrorState />}

        {view === "answer" && (
          <>
        <Question />

        <details open className="glass rounded-[14px] px-4 py-1">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">
            Checked {assistant.toolSteps.length} sources through the hub
          </summary>
          <ol className="mb-3 flex flex-col text-sm">
            {assistant.toolSteps.map((step) => (
              <li key={step.tool} className="flex flex-wrap gap-x-3 gap-y-1 border-t border-line-soft py-2">
                <span className="flex-[0_0_210px] font-mono text-[13px] font-medium">{step.tool}</span>
                <span className="flex-[1_1_200px] text-ink-soft">{step.result}</span>
                <span className="text-[13px] text-muted">{step.duration}</span>
              </li>
            ))}
          </ol>
        </details>

        <div className="flex max-w-[62ch] flex-col gap-3">
          {assistant.answer.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>

        <div className="glass flex flex-col gap-3 rounded-[14px] p-[18px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-[17px] font-semibold">{assistant.proposal.title}</h2>
            <Badge>{assistant.proposal.riskLabel}</Badge>
          </div>
          <div className="flex flex-col gap-1.5 rounded-lg border border-line-soft px-3.5 py-3">
            <span className="font-semibold">{assistant.proposal.issueTitle}</span>
            <span className="text-sm text-ink-soft">{assistant.proposal.issueSummary}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary">Approve and create issue</Button>
            <Button>Edit text</Button>
            <Button variant="danger">Reject</Button>
          </div>
          <p className="text-[13px] text-muted">Your approval covers this exact text and expires in 15 minutes.</p>
        </div>

          </>
        )}

        <div className="flex flex-col gap-2.5 border-t border-line pt-2">
          {view === "answer" && (
          <div className="flex flex-wrap gap-2 pt-2">
            {assistant.suggestions.map((s) => (
              <button
                key={s}
                type="button"
                className="min-h-11 rounded-full border border-control bg-transparent px-3.5 text-sm hover:bg-rail"
              >
                {s}
              </button>
            ))}
          </div>
          )}
          <label htmlFor="ask" className="text-sm font-medium">
            Ask about {project.name}
          </label>
          <div className="flex items-end gap-2">
            <textarea
              id="ask"
              rows={2}
              placeholder="For example: which commit added the most new errors this week?"
              className="min-w-0 flex-1 resize-y rounded-xl border border-control bg-surface p-3 text-[15px]"
            />
            {view === "working" ? (
              <Button>Stop</Button>
            ) : (
              <Button variant="primary">Send</Button>
            )}
          </div>
        </div>
      </section>

      {view === "answer" && (
      <aside aria-label="Evidence" className="glass flex min-w-0 flex-[1_1_320px] flex-col gap-[18px] rounded-[14px] p-5">
        <div>
          <h2 className="font-display text-[18px] font-semibold">Evidence</h2>
          <p className="mt-1 text-[13px] text-muted">
            What the answer is based on. Text that comes from a provider is marked untrusted.
          </p>
        </div>

        {assistant.evidence.map((item) => (
          <div key={item.title} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{item.title}</h3>
              {item.untrusted && <UntrustedChip />}
            </div>
            {item.code && <CodeBlock code={item.code} />}
            {item.note && <p className={item.code ? "text-[13px] text-muted" : "text-sm text-ink-soft"}>{item.note}</p>}
          </div>
        ))}

        <Link href="/activity" className="self-start py-2.5 text-sm font-medium">
          Open the full trace tr_5c19e2
        </Link>
      </aside>
      )}
    </div>
  );
}
