// Checkbox that turns one MCP tool on or off on the Tool settings screen, through setToolEnabled.
// The 44px label keeps the click target large while the box itself stays small.
"use client";

import { useState, useTransition } from "react";
import { setToolEnabled } from "@/lib/actions";

export function ToolToggle({ name, defaultEnabled }: { name: string; defaultEnabled: boolean }) {
  const [enabled, setEnabled] = useState(defaultEnabled);
  const [message, setMessage] = useState("");
  const [, startTransition] = useTransition();

  function change(next: boolean) {
    setEnabled(next);
    startTransition(async () => setMessage((await setToolEnabled(name, next)).message));
  }

  return (
    <label className="relative inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        checked={enabled}
        onChange={(e) => change(e.target.checked)}
        aria-label={`Allow ${name}`}
        className="size-[18px] accent-accent-line"
      />
      <span role="status" className="sr-only">
        {message}
      </span>
    </label>
  );
}
