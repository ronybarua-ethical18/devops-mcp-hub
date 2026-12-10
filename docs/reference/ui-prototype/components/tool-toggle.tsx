// Checkbox that turns one MCP tool on or off on the Tool settings screen (local state only).
// The 44px label keeps the click target large while the box itself stays small.
"use client";

import { useState } from "react";

export function ToolToggle({ name, defaultEnabled }: { name: string; defaultEnabled: boolean }) {
  const [enabled, setEnabled] = useState(defaultEnabled);

  return (
    <label className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        checked={enabled}
        onChange={(e) => setEnabled(e.target.checked)}
        aria-label={`Allow ${name}`}
        className="size-[18px] accent-accent-line"
      />
    </label>
  );
}
