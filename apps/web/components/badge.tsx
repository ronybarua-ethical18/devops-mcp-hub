// Status badges (neutral, waiting = amber, blocked = coral) with a small leading dot,
// and the outline chip that marks provider text the AI must not trust.
import type { ReactNode } from "react";
import type { Tone } from "@/lib/types";

const toneClasses: Record<Tone, string> = {
  neutral: "bg-rail text-ink-soft",
  waiting: "bg-wait-bg text-wait",
  blocked: "bg-block-bg text-block",
};

const dotClasses: Record<Tone, string> = {
  neutral: "bg-ink-soft",
  waiting: "bg-wait",
  blocked: "bg-block",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-medium ${toneClasses[tone]}`}
    >
      <span aria-hidden="true" className={`size-1.5 flex-none rounded-full ${dotClasses[tone]}`} />
      {children}
    </span>
  );
}

/** Outline chip for provider text the AI must not trust. */
export function UntrustedChip() {
  return (
    <span className="rounded-full border border-control px-2 py-px text-xs text-ink-soft">
      Untrusted text
    </span>
  );
}
