// Sign-in page: why the hub is safe on the left, and one "Continue to sign in" that hands off to Auth0's
// hosted login (email, Google or GitHub). The hub itself never shows a password field.
import type { Metadata } from "next";
import { AuthHeader } from "@/components/auth-header";
import { ButtonLink } from "@/components/buttons";
import { CheckIcon } from "@/components/icons";

export const metadata: Metadata = { title: "Sign in · DevOps MCP Hub" };

const promises = [
  "Provider tokens never reach the AI",
  "Every change waits for a person",
  "One trace for every question",
];

export default function SignInPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <AuthHeader />
      <main className="mx-auto grid w-full max-w-[1200px] flex-1 items-center gap-12 px-6 py-10 md:grid-cols-[1.1fr_1fr] md:px-8">
        <section className="flex flex-col gap-6">
          <span className="font-mono text-xs tracking-[0.14em] text-muted uppercase">
            One endpoint · your keys stay here
          </span>
          <h1 className="max-w-[14ch] font-display text-[44px] leading-[1.02] font-extrabold tracking-[-0.03em] md:text-[60px]">
            Investigate production, <span className="text-accent-text">safely.</span>
          </h1>
          <p className="max-w-[46ch] text-[17px] text-ink-soft">
            Sign in to see what your AI clients looked up, approve the changes they propose, and
            manage your connections.
          </p>
          <ul className="flex flex-col gap-2.5">
            {promises.map((p) => (
              <li key={p} className="flex items-center gap-2.5">
                <CheckIcon size={18} />
                {p}
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col gap-4">
          <div className="glass flex flex-col gap-5 rounded-[18px] p-7">
            <div className="flex flex-col gap-1.5">
              <h2 className="font-display text-[28px] font-bold">Sign in</h2>
              <p className="text-ink-soft">
                New here? Signing in for the first time creates your account.
              </p>
            </div>
            <ButtonLink href="/welcome" className="w-full text-base">
              Continue to sign in →
            </ButtonLink>
            <p className="text-sm text-muted">
              You&apos;ll sign in on our Auth0 page with email, Google or GitHub. The hub never sees
              your password.
            </p>
            <p className="rounded-xl bg-rail px-4 py-3 text-sm text-ink-soft">
              Signing in to an AI client? Use the hub&apos;s MCP link there instead; it opens this
              same page.
            </p>
          </div>
          <p className="text-center text-[13px] text-muted">
            By continuing you agree to the <a href="#">terms</a> and <a href="#">privacy notice</a>.
          </p>
        </section>
      </main>
    </div>
  );
}
