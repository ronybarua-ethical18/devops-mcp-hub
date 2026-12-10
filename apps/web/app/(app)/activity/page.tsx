// Activity screen: every tool call (with result size) from every AI client, filterable, and below
// the table the trace picked with ?trace=<id> (the newest one when none is picked), as a timeline.
import { Suspense } from "react";
import { ActivityTable } from "@/components/activity-table";
import { ButtonLink } from "@/components/buttons";
import { PageHeader } from "@/components/panel";
import { TraceTimeline } from "@/components/trace-timeline";
import { getTrace, listToolCalls } from "@/lib/data";
import type { Trace } from "@/lib/types";

type SearchParams = Promise<{ trace?: string | string[] }>;

const panelClass = "glass flex min-w-0 flex-col gap-4 rounded-[14px] p-5";

function pickTraceId(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function TraceDetail({ trace }: { trace: Trace }) {
  return (
    <aside aria-label="Trace detail" className={panelClass}>
      <div className="flex flex-col gap-1.5">
        <h2 className="font-display text-[18px] font-semibold">
          Trace <span className="font-mono font-medium break-all">{trace.id}</span>
        </h2>
        <p className="text-[15px]">&quot;{trace.question}&quot;</p>
        <p className="text-[13px] text-muted">
          Asked by {trace.askedBy} from {trace.client} at {trace.askedAt}
        </p>
      </div>
      <TraceTimeline steps={trace.steps} />
      {trace.steps.some((s) => s.waiting) && (
        <ButtonLink href="/approvals" className="self-start">
          Review this approval
        </ButtonLink>
      )}
    </aside>
  );
}

async function ActivityBody({ searchParams }: { searchParams: SearchParams }) {
  const [calls, { trace: picked }] = await Promise.all([listToolCalls(), searchParams]);
  if (calls.length === 0) {
    return (
      <section className={`${panelClass} items-center py-10 text-center text-ink-soft`}>
        No tool calls yet. Ask Claude something through your MCP link.
      </section>
    );
  }
  const trace = await getTrace(pickTraceId(picked));

  return (
    <div className="flex flex-col gap-5">
      <div className="min-w-0">
        <ActivityTable calls={calls} selectedTraceId={trace?.id ?? null} />
      </div>
      {trace ? (
        <TraceDetail trace={trace} />
      ) : (
        <aside aria-label="Trace detail" className={`${panelClass} text-ink-soft`}>
          No details for this trace yet.
        </aside>
      )}
    </div>
  );
}

export default function ActivityPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <>
      <PageHeader
        title="Activity"
        description="Every tool call from every AI client, as it happens."
        action={
          <span className="glass inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm">
            <span aria-hidden="true" className="size-2 rounded-full bg-accent-line" />
            Live
          </span>
        }
      />
      <Suspense fallback={<div className={`${panelClass} h-64`} aria-busy="true" />}>
        <ActivityBody searchParams={searchParams} />
      </Suspense>
    </>
  );
}
