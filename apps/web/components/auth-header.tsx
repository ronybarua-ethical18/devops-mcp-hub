// Top bar for the pages outside the app (sign-in, first sign-in, account states):
// the hub logo linking home on the left, an optional slot and the theme toggle on the right.
import Link from "next/link";
import type { ReactNode } from "react";
import { HubMark } from "./icons";
import { ThemeToggle } from "./theme-toggle";

export function AuthHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center justify-between gap-4 px-6 py-5 md:px-8">
      <Link
        href="/"
        className="flex min-h-11 items-center gap-2.5 font-display text-[17px] font-bold text-ink no-underline hover:text-ink"
      >
        <HubMark size={24} />
        DevOps MCP Hub
      </Link>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {children}
        <ThemeToggle />
      </div>
    </header>
  );
}
