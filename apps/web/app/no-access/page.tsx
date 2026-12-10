// Shown when the signed-in account isn't a member of the workspace it tried to open.
// Coral with glow (the spec's one auth page that glows); offers another account or a new workspace.
import type { Metadata } from "next";
import { AccountState } from "@/components/account-state";
import { ButtonLink } from "@/components/buttons";

export const metadata: Metadata = { title: "No access · DevOps MCP Hub" };

export default function NoAccessPage() {
  return (
    <AccountState
      tone="blocked"
      badge="No access"
      title="You don't have access to this workspace."
      actions={
        <>
          <ButtonLink href="/signin" variant="secondary">
            Use another account
          </ButtonLink>
          <ButtonLink href="/welcome" variant="secondary">
            Create my own workspace
          </ButtonLink>
        </>
      }
    >
      <p>
        You&apos;re signed in as <span className="font-mono">sam@example.com</span>, but this
        account isn&apos;t a member of <span className="font-mono">acme</span>. Ask a workspace
        admin to invite you, or sign in with another account.
      </p>
      <p className="text-sm text-muted">
        Reference <span className="font-mono">tr_0f3a91</span>
      </p>
    </AccountState>
  );
}
