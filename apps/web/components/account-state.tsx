// Shared layout for the three account-state pages (signed out, session expired, no access):
// one centred glass card with a badge, a heading, the explanation and the actions.
import type { ReactNode } from "react";
import type { Tone } from "@/lib/types";
import { AuthHeader } from "./auth-header";
import { Badge } from "./badge";

const cardTone: Record<Tone, string> = {
  neutral: "",
  waiting: "border-wait-border",
  blocked: "border-block-border shadow-glow-block",
};

export function AccountState({
  tone,
  badge,
  title,
  children,
  actions,
}: {
  tone: Tone;
  badge: string;
  title: string;
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <AuthHeader />
      <main className="flex flex-1 items-center justify-center px-6 py-10">
        <section
          className={`glass flex w-full max-w-[520px] flex-col gap-4 rounded-[18px] p-7 ${cardTone[tone]}`}
        >
          <span className="self-start">
            <Badge tone={tone}>{badge}</Badge>
          </span>
          <h1 className="font-display text-[32px] leading-tight font-bold tracking-[-0.02em]">
            {title}
          </h1>
          <div className="flex flex-col gap-3 text-ink-soft">{children}</div>
          <div className="flex flex-wrap gap-2 pt-1">{actions}</div>
        </section>
      </main>
    </div>
  );
}
