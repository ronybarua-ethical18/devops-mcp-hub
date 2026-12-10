// Pure redactors: secrets (tokens, secret-named values, random-looking strings) and personal data become [REDACTED:<kind>].
// redactSecrets runs over build-log lines; scrubText (secrets, then personal data) over Sentry text. Linear-time, never throw.

import { redactPrivateKeys } from "./pem.js";
import { KNOWN_PATTERNS } from "./patterns.js";
import { redactPii } from "./pii.js";
import { redactAssignments, redactEntropyRuns } from "./scan.js";

export { redactPii };

export interface Redaction {
  /** The input with every secret replaced. */
  text: string;
  /** Number of replacements made. */
  count: number;
}

/** Replaces every secret in `text` with [REDACTED:<kind>]. Pure, synchronous, line-safe. */
export function redactSecrets(text: string): Redaction {
  try {
    return redact(text);
  } catch {
    // Fail closed: if a scan ever cannot finish, nothing from the input reaches the caller.
    return { text: "[REDACTED:unprocessable]", count: 1 };
  }
}

function redact(text: string): Redaction {
  let count = 0;
  const bump = () => {
    count += 1;
  };

  // 1. Known formats. A replacer may return the match unchanged to decline it (not counted).
  let out = redactPrivateKeys(text, bump);
  for (const pattern of KNOWN_PATTERNS) {
    out = out.replace(pattern.regex, (match: string, group1?: string) => {
      const replaced = pattern.replace(match, group1);
      if (replaced !== match) count += 1;
      return replaced;
    });
  }

  // 2. Secret-named assignments (a value that already holds a redaction is not counted again).
  out = redactAssignments(out, bump);

  // 3. High-entropy runs.
  out = redactEntropyRuns(out, bump);

  return { text: out, count };
}

/** redactSecrets, then redactPii; `count` is the sum. The one function Sentry text goes through. */
export function scrubText(text: string): Redaction {
  const secrets = redactSecrets(text);
  const pii = redactPii(secrets.text);
  return { text: pii.text, count: secrets.count + pii.count };
}
