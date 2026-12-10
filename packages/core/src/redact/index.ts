// Pure secret redactor: replaces tokens, secret-named values and random-looking strings with [REDACTED:<kind>].
// Runs over every build-log line before it goes to an AI model; synchronous, linear-time, idempotent, never throws.

import { redactPrivateKeys } from "./pem.js";
import { KNOWN_PATTERNS } from "./patterns.js";
import { redactAssignments, redactEntropyRuns } from "./scan.js";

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
