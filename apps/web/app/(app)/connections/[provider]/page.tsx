// Connect one provider: GitHub App install (with the ownership-check result), Vercel and Sentry token forms
// (Sentry adds the release-name rule) and the PostgreSQL form. Tokens are password fields, never pre-filled.
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import Loading from "../../loading";
import { Badge } from "@/components/badge";
import { ButtonLink, buttonStyles } from "@/components/buttons";
import { ConnectForm } from "@/components/connect-form";
import { CheckIcon } from "@/components/icons";
import { PageHeader } from "@/components/panel";
import { ReleaseRuleForm } from "@/components/release-rule-form";
import { PROVIDER_SLUGS, getConnection, isProviderSlug } from "@/lib/data";
import type { Connection, ProviderSlug } from "@/lib/types";

const LABELS: Record<ProviderSlug, string> = {
  github: "GitHub",
  vercel: "Vercel",
  sentry: "Sentry",
  postgres: "PostgreSQL",
};

export function generateStaticParams() {
  return PROVIDER_SLUGS.map((provider) => ({ provider }));
}

const inputClass = "min-h-11 w-full rounded-xl border border-control bg-surface px-3 text-[15px]";

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      {children}
      {hint && <p className="text-[13px] text-muted">{hint}</p>}
    </div>
  );
}

function TokenInput({ id, name }: { id: string; name: string }) {
  return (
    <input
      id={id}
      name={name}
      type="password"
      autoComplete="off"
      spellCheck={false}
      className={inputClass}
    />
  );
}

function GitHub() {
  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      <section className="glass flex flex-col gap-3.5 rounded-[14px] p-6">
        <span className="font-mono text-xs tracking-[0.14em] text-muted uppercase">Step 1</span>
        <h2 className="font-display text-[22px] font-bold">Install the GitHub App</h2>
        <p className="text-sm text-ink-soft">
          GitHub opens in this tab. Pick the account and the repositories the hub may read. Then
          GitHub asks you to authorize the app, so the hub can check that you manage this
          installation.
        </p>
        <a className={`${buttonStyles.primary} self-start`} href="#">
          Install on GitHub →
        </a>
        <p className="text-[13px] text-muted">The link works for 10 minutes and only once.</p>
      </section>
      <section className="flex flex-col gap-3">
        <span className="font-mono text-xs tracking-[0.14em] text-muted uppercase">
          Step 2 · when you come back
        </span>
        <div className="glass flex items-start gap-3 rounded-[14px] px-[18px] py-4">
          <span
            aria-hidden="true"
            className="mt-1.5 size-2.5 flex-none rounded-full border-2 border-accent-line"
          />
          <div>
            <p className="font-semibold">Checking the installation…</p>
            <p className="text-[13px] text-muted">
              The hub asks GitHub whether your account can manage installation{" "}
              <span className="font-mono">48213907</span>.
            </p>
          </div>
        </div>
        <div className="glass flex items-start gap-3 rounded-[14px] px-[18px] py-4">
          <CheckIcon size={18} className="mt-0.5 flex-none text-accent-line" />
          <div>
            <p className="font-semibold">GitHub connected</p>
            <p className="text-[13px] text-muted">
              Installation on <span className="font-mono">acme</span>, 3 repositories, linked to
              this workspace by Rony.
            </p>
          </div>
        </div>
        <div className="flex flex-col gap-2.5 rounded-[14px] border border-block-border bg-block-bg px-[18px] py-4">
          <span className="self-start">
            <Badge tone="blocked">Not linked</Badge>
          </span>
          <p className="font-semibold text-block-ink">You can&apos;t link this installation</p>
          <p className="text-sm text-block-ink">
            Your GitHub account doesn&apos;t manage the installation on{" "}
            <span className="font-mono">acme</span>, or it&apos;s already linked to another
            workspace. Nothing was saved.
          </p>
          <ButtonLink href="/connections/github" variant="secondary" className="self-start">
            Start again
          </ButtonLink>
        </div>
      </section>
    </div>
  );
}

function Vercel() {
  return (
    <div className="max-w-[720px]">
      <ConnectForm provider="vercel" title="Connect Vercel">
        <Field
          id="v-token"
          label="Access token"
          hint="Create one in Vercel under Account settings, Tokens. Read access is enough."
        >
          <TokenInput id="v-token" name="token" />
        </Field>
        <Field
          id="v-team"
          label={
            <>
              Team ID{" "}
              <span className="font-normal text-muted">(leave empty for a personal account)</span>
            </>
          }
        >
          <input id="v-team" name="team" placeholder="team_…" className={inputClass} />
        </Field>
        <Field id="v-projects" label="Projects" hint="Separate names with commas. Up to 50.">
          <input id="v-projects" name="projects" defaultValue="my-shop" className={inputClass} />
        </Field>
      </ConnectForm>
    </div>
  );
}

function Sentry({ connection: sentry }: { connection: Connection }) {
  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      <ConnectForm
        provider="sentry"
        title="Connect Sentry"
        aside={
          sentry.lastError && (
            <p className="rounded-xl border border-block-border bg-block-bg px-3.5 py-3 text-sm text-block-ink">
              {sentry.lastError.message}
            </p>
          )
        }
      >
        <Field
          id="s-token"
          label="Auth token"
          hint={
            <>
              An internal integration token with{" "}
              <span className="font-mono">org:read, project:read, event:read</span>.
            </>
          }
        >
          <TokenInput id="s-token" name="token" />
        </Field>
        <div className="flex flex-wrap gap-3">
          <Field id="s-region" label="Region">
            <select id="s-region" name="region" defaultValue="us" className={inputClass}>
              <option value="us">US</option>
              <option value="eu">EU</option>
            </select>
          </Field>
          <Field id="s-org" label="Organization">
            <input id="s-org" name="organization" defaultValue="acme" className={inputClass} />
          </Field>
        </div>
        <Field id="s-projects" label="Projects">
          <input
            id="s-projects"
            name="projects"
            defaultValue="my-shop-web"
            className={inputClass}
          />
        </Field>
      </ConnectForm>
      <ReleaseRuleForm project="my-shop-web" initial={sentry.releaseRule ?? { kind: "sha" }} />
    </div>
  );
}

function Postgres() {
  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      <ConnectForm provider="postgres" title="Connect PostgreSQL">
        <div className="flex flex-wrap gap-3">
          <Field id="p-host" label="Host">
            <input
              id="p-host"
              name="host"
              defaultValue="ep-calm-sea.eu-central-1.aws.neon.tech"
              className={inputClass}
            />
          </Field>
          <Field id="p-port" label="Port">
            <input
              id="p-port"
              name="port"
              defaultValue="5432"
              inputMode="numeric"
              className={inputClass}
            />
          </Field>
        </div>
        <div className="flex flex-wrap gap-3">
          <Field id="p-db" label="Database">
            <input id="p-db" name="database" defaultValue="my_shop" className={inputClass} />
          </Field>
          <Field id="p-user" label="Read-only role">
            <input id="p-user" name="role" defaultValue="hub_reader" className={inputClass} />
          </Field>
        </div>
        <Field id="p-pass" label="Password">
          <TokenInput id="p-pass" name="password" />
        </Field>
        <Field id="p-schemas" label="Schemas the AI can see">
          <input
            id="p-schemas"
            name="schemas"
            defaultValue="public, analytics"
            className={inputClass}
          />
        </Field>
        <p className="text-[13px] text-muted">
          TLS is always required. Private and internal network addresses are refused.
        </p>
      </ConnectForm>
      <section className="glass flex flex-col gap-3 rounded-[14px] p-6">
        <h2 className="font-display text-[20px] font-bold">Test results</h2>
        <ul className="flex flex-col gap-2.5 text-sm">
          <li className="flex gap-2">
            <CheckIcon size={16} className="mt-1 flex-none text-accent-line" />
            Host is a public address, TLS verified
          </li>
          <li className="flex gap-2">
            <CheckIcon size={16} className="mt-1 flex-none text-accent-line" />
            <span>
              Signed in as <span className="font-mono">hub_reader</span>
            </span>
          </li>
          <li className="flex flex-col gap-1.5 rounded-xl border border-block-border bg-block-bg p-3 text-block-ink">
            <span className="font-semibold">This role can write.</span>
            <span>
              It has INSERT on <span className="font-mono">public.orders</span>. Use a role with
              read access only. Nothing was saved.
            </span>
          </li>
        </ul>
      </section>
    </div>
  );
}

const BODIES: Record<ProviderSlug, (props: { connection: Connection }) => ReactNode> = {
  github: GitHub,
  vercel: Vercel,
  sentry: Sentry,
  postgres: Postgres,
};

async function ProviderScreen({ params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const connection = await getConnection(provider);
  if (!connection || !isProviderSlug(provider)) notFound();
  const slug = provider;
  const Body = BODIES[slug];

  return (
    <>
      <PageHeader
        title={`Connect ${LABELS[slug]}`}
        description="Keys go to the hub only and are never shown again."
        action={
          <Link href="/connections" className="py-2.5 text-sm font-medium">
            ← All connections
          </Link>
        }
      />
      <nav aria-label="Provider" className="flex flex-wrap gap-1.5">
        {PROVIDER_SLUGS.map((p) => (
          <Link
            key={p}
            href={`/connections/${p}`}
            aria-current={p === slug ? "page" : undefined}
            className={buttonStyles[p === slug ? "primary" : "secondary"]}
          >
            {LABELS[p]}
          </Link>
        ))}
      </nav>
      <Body connection={connection} />
    </>
  );
}

// params is awaited inside <Suspense>, as Next 16 asks with Partial Prefetching on.
export default function ConnectProviderPage({ params }: { params: Promise<{ provider: string }> }) {
  return (
    <Suspense fallback={<Loading />}>
      <ProviderScreen params={params} />
    </Suspense>
  );
}
