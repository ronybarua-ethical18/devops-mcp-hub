// Activity screen: every tool call (with result size) from every AI client, filterable,
// and below the table the trace of the selected call drawn as a timeline.
import { ActivityTable } from "@/components/activity-table";
import { ButtonLink } from "@/components/buttons";
import { PageHeader } from "@/components/panel";
import { TraceTimeline } from "@/components/trace-timeline";
import { selectedTrace, toolCalls } from "@/lib/mock-data";

export default function ActivityPage() {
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

      <div className="flex flex-col gap-5">
        <div className="min-w-0">
          <ActivityTable calls={toolCalls} selectedTraceId={selectedTrace.id} />
        </div>

        <aside
          aria-label="Trace detail"
          className="glass flex min-w-0 flex-col gap-4 rounded-[14px] p-5"
        >
          <div className="flex flex-col gap-1.5">
            <h2 className="font-display text-[18px] font-semibold">
              Trace <span className="font-mono font-medium break-all">{selectedTrace.id}</span>
            </h2>
            <p className="text-[15px]">&quot;{selectedTrace.question}&quot;</p>
            <p className="text-[13px] text-muted">
              Asked by {selectedTrace.askedBy} from {selectedTrace.client} at {selectedTrace.askedAt}
            </p>
          </div>
          <TraceTimeline steps={selectedTrace.steps} />
          <ButtonLink href="/approvals" className="self-start">
            Review this approval
          </ButtonLink>
        </aside>
      </div>
    </>
  );
}
