// Sentry "How your releases are named" form: the SHA itself, text before the SHA, or a {project}/{sha}
// pattern, with a live preview of the release the hub will search for and a coral message for bad patterns.
"use client";

import { useState, useTransition } from "react";
import { patternProblem, releaseNameFor, type ReleaseRule } from "@hub/core/release-rule";
import { saveReleaseRule } from "@/lib/actions";
import type { ActionResult } from "@/lib/actions/result";
import { Button } from "./buttons";

type Kind = ReleaseRule["kind"];

const SAMPLE_SHA = "a1b2c3d";

const options: { kind: Kind; label: string; example: string }[] = [
  { kind: "sha", label: "The release is the commit SHA", example: "a1b2c3d" },
  { kind: "prefix", label: "Text before the SHA", example: "app@a1b2c3d" },
  { kind: "pattern", label: "A pattern", example: "{project}@{sha}" },
];

const inputClass = "min-h-11 rounded-xl border bg-surface px-3 font-mono text-sm";

export function ReleaseRuleForm({ project, initial }: { project: string; initial: ReleaseRule }) {
  const [kind, setKind] = useState<Kind>(initial.kind);
  const [prefix, setPrefix] = useState(initial.kind === "prefix" ? initial.prefix : `${project}@`);
  const [pattern, setPattern] = useState(
    initial.kind === "pattern" ? initial.pattern : "{project}@{sha}",
  );

  const rule: ReleaseRule =
    kind === "sha" ? { kind } : kind === "prefix" ? { kind, prefix } : { kind, pattern };
  const problem = kind === "pattern" ? patternProblem(pattern) : null;
  const [result, setResult] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  function save() {
    startTransition(async () => setResult(await saveReleaseRule(project, rule)));
  }

  return (
    <section className="glass flex flex-col gap-4 rounded-[14px] p-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="font-display text-[22px] font-bold">How your releases are named</h2>
        <p className="text-sm text-ink-soft">
          The hub joins a Sentry release to its Vercel deploy and GitHub commit by the commit SHA.
          Tell it where the SHA sits in your release names for{" "}
          <span className="font-mono">{project}</span>.
        </p>
      </div>
      <fieldset className="flex flex-col gap-2.5">
        <legend className="sr-only">Release name format</legend>
        {options.map((o) => (
          <label
            key={o.kind}
            className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border border-line px-3 py-2 has-[:checked]:border-accent-line has-[:checked]:bg-accent-tint"
          >
            <input
              type="radio"
              name="release-rule"
              checked={kind === o.kind}
              onChange={() => setKind(o.kind)}
              className="size-[18px] accent-accent-line"
            />
            {o.label}
            <span className="ml-auto font-mono text-[13px] text-muted">{o.example}</span>
          </label>
        ))}
      </fieldset>

      {kind === "prefix" && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="rr-prefix" className="text-sm font-semibold">
            Text before the SHA
          </label>
          <input
            id="rr-prefix"
            value={prefix}
            maxLength={64}
            onChange={(e) => setPrefix(e.target.value)}
            className={`${inputClass} border-control`}
          />
        </div>
      )}
      {kind === "pattern" && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="rr-pattern" className="text-sm font-semibold">
            Pattern
          </label>
          <input
            id="rr-pattern"
            value={pattern}
            maxLength={64}
            onChange={(e) => setPattern(e.target.value)}
            aria-invalid={problem ? true : undefined}
            aria-describedby="rr-pattern-help"
            className={`${inputClass} ${problem ? "border-block" : "border-control"}`}
          />
          <p id="rr-pattern-help" className="text-[13px] text-muted">
            Use <span className="font-mono">{"{sha}"}</span> once;{" "}
            <span className="font-mono">{"{project}"}</span> is optional.
          </p>
          <p role="status" className="text-[13px] text-block empty:hidden">
            {problem}
          </p>
        </div>
      )}

      <div className="flex flex-col gap-1 rounded-xl bg-rail px-4 py-3">
        <span className="font-mono text-xs tracking-[0.14em] text-muted uppercase">
          Preview for commit {SAMPLE_SHA}
        </span>
        <p className="text-sm">
          The hub searches Sentry for release{" "}
          <span className="font-mono break-all text-accent-text">
            {problem ? "—" : releaseNameFor(rule, SAMPLE_SHA, project)}
          </span>
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button className="self-start" disabled={problem !== null || pending} onClick={save}>
          Save rule
        </Button>
        <p
          role="status"
          className={`text-sm ${result?.ok === false ? "text-block" : "text-ink-soft"}`}
        >
          {result?.message}
        </p>
      </div>
    </section>
  );
}
