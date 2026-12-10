// How a project's Sentry releases are named, and the release name the hub searches for a given commit.
// Used by the Sentry connect form's live preview; the hub applies the same rule before searching (ADR 0009).

export type ReleaseRule =
  | { kind: "sha" }
  | { kind: "prefix"; prefix: string }
  | { kind: "pattern"; pattern: string };

export function releaseNameFor(rule: ReleaseRule, sha: string, project: string): string {
  switch (rule.kind) {
    case "sha":
      return sha;
    case "prefix":
      return `${rule.prefix}${sha}`;
    case "pattern":
      return rule.pattern.split("{project}").join(project).split("{sha}").join(sha);
  }
}

/** Why a custom pattern can't be saved, in words for the form; null when it is fine. */
export function patternProblem(pattern: string): string | null {
  const count = pattern.split("{sha}").length - 1;
  if (count === 0) return "The pattern needs {sha}.";
  if (count > 1) return "Use {sha} only once.";
  return null;
}
