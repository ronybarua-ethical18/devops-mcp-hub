// Shown when the dashboard session timed out. Amber, because it waits for you to sign in again;
// it says nothing was sent and which page you return to.
import type { Metadata } from "next";
import { AccountState } from "@/components/account-state";
import { ButtonLink } from "@/components/buttons";

export const metadata: Metadata = { title: "Session expired · DevOps MCP Hub" };

export default function SessionExpiredPage() {
  return (
    <AccountState
      tone="waiting"
      badge="Session expired"
      title="Please sign in again."
      actions={<ButtonLink href="/signin">Sign in again</ButtonLink>}
    >
      <p>
        You were away for a while, so the hub signed you out to keep your workspace safe. Nothing you were doing was
        sent.
      </p>
      <p className="text-sm text-muted">
        You&apos;ll come back to <span className="font-mono">/approvals</span> after you sign in.
      </p>
    </AccountState>
  );
}
