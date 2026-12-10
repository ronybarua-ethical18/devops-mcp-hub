// Shown after signing out of the dashboard. AI clients keep their own sign-in, so they keep working.
// Neutral tone: nothing went wrong.
import type { Metadata } from "next";
import { AccountState } from "@/components/account-state";
import { ButtonLink } from "@/components/buttons";

export const metadata: Metadata = { title: "Signed out · DevOps MCP Hub" };

export default function SignedOutPage() {
  return (
    <AccountState
      tone="neutral"
      badge="Signed out"
      title="You're signed out."
      actions={
        <>
          <ButtonLink href="/signin">Sign in again</ButtonLink>
          <ButtonLink href="/" variant="secondary">
            Back to home
          </ButtonLink>
        </>
      }
    >
      <p>Your AI clients keep working with their own sign-in. Only this browser was signed out.</p>
    </AccountState>
  );
}
