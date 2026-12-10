// The Limits form on Tool settings: sends every limit to saveSettings and shows the answer next to
// the Save button. Field values stay uncontrolled, as typed by the person.
"use client";

import { useActionState, type ReactNode } from "react";
import { saveSettings } from "@/lib/actions";
import type { ActionResult } from "@/lib/actions/result";
import { Button } from "./buttons";

export function SettingsForm({ children }: { children: ReactNode }) {
  const [result, send, pending] = useActionState<ActionResult | null, FormData>(
    (_previous, formData) => saveSettings(formData),
    null,
  );

  return (
    <form action={send} className="flex flex-col gap-4">
      {children}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <p role="status" className="text-sm text-ink-soft">
          {result?.message}
        </p>
        <Button variant="primary" type="submit" disabled={pending}>
          Save changes
        </Button>
      </div>
    </form>
  );
}
