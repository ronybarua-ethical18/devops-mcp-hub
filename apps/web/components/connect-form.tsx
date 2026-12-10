// The form card on each connect page: sends its fields to testAndSaveConnection and shows the answer.
// Token fields stay uncontrolled and the form is cleared after sending, so a token never lingers.
"use client";

import { useActionState, type ReactNode } from "react";
import { testAndSaveConnection } from "@/lib/actions";
import type { ActionResult } from "@/lib/actions/result";
import type { ProviderSlug } from "@/lib/types";
import { Button } from "./buttons";

export function ConnectForm({
  provider,
  title,
  children,
  aside,
}: {
  provider: ProviderSlug;
  title: string;
  children: ReactNode;
  /** Shown above the fields, e.g. the hub's message about the last failed test */
  aside?: ReactNode;
}) {
  const [result, send, pending] = useActionState<ActionResult | null, FormData>(
    (_previous, formData) => testAndSaveConnection(provider, formData),
    null,
  );

  return (
    <form action={send} className="glass flex min-w-0 flex-col gap-4 rounded-[14px] p-6">
      <h2 className="font-display text-[22px] font-bold">{title}</h2>
      {aside}
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" type="submit" disabled={pending}>
          Test and save
        </Button>
        <p
          role="status"
          className={`text-sm ${result?.ok === false ? "text-block" : "text-ink-soft"}`}
        >
          {result?.message}
        </p>
      </div>
    </form>
  );
}
