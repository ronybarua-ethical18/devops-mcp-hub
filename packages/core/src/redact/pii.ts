// Personal-data scrubber: replaces auth headers, cookies, emails and IP addresses with [REDACTED:<kind>].
// Runs over every Sentry string the hub keeps; synchronous, linear-time, idempotent, never throws.

import type { Redaction } from "./index.js";

/** A value that is already exactly one redaction (so a second pass changes nothing). */
const WHOLE_MARK = /^[ \t]*\[REDACTED:[a-z_]+\][ \t]*$/;

/**
 * A header name and its separator, in the forms events carry: `Cookie: v`, JSON `"cookie": "v"`, Python
 * `'Cookie': 'v'`, Ruby `"Cookie" => "v"`, form `cookie=v`, and Sentry's pair list `["Cookie", "v"]` (the comma form
 * only with both name and value quoted, so prose like "the cookie, then" is kept). A quoted value ends at its own
 * closing quote; an unquoted one at the line end. The name must stand alone (`cookieJar` has no separator after it).
 */
function headerRegex(names: string): RegExp {
  const name = `\\b(?:${names})`;
  const plain = `${name}['"]?[ \\t]*(?::|=>|=)[ \\t]*`;
  const pair = `["'](?:${names})["'][ \\t]*,[ \\t]*(?=["'])`;
  // Groups: 1 = head (name, separator and any opening quote), 2 = the quote, 3 = quoted value, 4 = unquoted value.
  return new RegExp(
    `((?:${plain}|${pair})(?:(["'])|))(?:((?:(?!\\2)[^\\r\\n])+)(?=\\2)|([^"'\\r\\n][^\\r\\n]*))`,
    "gi",
  );
}

const HEADERS: ReadonlyArray<{ kind: string; regex: RegExp }> = [
  { kind: "authorization", regex: headerRegex("(?:proxy-)?authorization") },
  { kind: "cookie", regex: headerRegex("(?:set-)?cookie") },
];

/**
 * An email: a local part that starts a run (the lookbehind keeps the scan linear), at most 64 characters,
 * then at most 10 domain labels and a letters-only TLD. `foo@1.2.3` and `@scope/pkg` have no such TLD.
 */
const EMAIL =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.){1,10}[A-Za-z]{2,24}(?![A-Za-z0-9-])/g;

const OCTET = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
/** Four octets, not part of a longer dotted run (`1.2.3.4.5` and `999.1.1.1` are kept). */
const IPV4 = new RegExp(`(?<![\\d.])(?:${OCTET}\\.){3}${OCTET}(?!\\.?\\d)`, "g");

/** The full 8-group form, or a `::` form; a `::` form is only redacted with 3+ hex groups (so `a::b` stays). */
const IPV6 =
  /(?<![\w:])(?:(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}|(?:[0-9A-Fa-f]{1,4}:){0,6}[0-9A-Fa-f]{0,4}::(?:[0-9A-Fa-f]{1,4}:){0,6}[0-9A-Fa-f]{0,4})(?![\w:])/g;
const MIN_COMPRESSED_GROUPS = 3;

/** Replaces personal data in `text` with [REDACTED:<kind>]. Pure, synchronous, linear time, never throws. */
export function redactPii(text: string): Redaction {
  try {
    return scrub(text);
  } catch {
    // Fail closed, as redactSecrets does: nothing from an input that could not be scanned is returned.
    return { text: "[REDACTED:unprocessable]", count: 1 };
  }
}

function scrub(text: string): Redaction {
  let count = 0;
  let out = text;

  for (const { kind, regex } of HEADERS) {
    out = out.replace(regex, (...groups: unknown[]) => {
      const match = String(groups[0]);
      const head = String(groups[1]);
      const value = typeof groups[3] === "string" ? groups[3] : String(groups[4] ?? "");
      if (WHOLE_MARK.test(value)) return match;
      count += 1;
      return `${head}[REDACTED:${kind}]`;
    });
  }
  out = out.replace(EMAIL, () => {
    count += 1;
    return "[REDACTED:email]";
  });
  out = out.replace(IPV4, () => {
    count += 1;
    return "[REDACTED:ip]";
  });
  out = out.replace(IPV6, (match: string) => {
    if (match.includes("::")) {
      const groups = match.split(":").filter((g) => g.length > 0).length;
      if (groups < MIN_COMPRESSED_GROUPS) return match;
    }
    count += 1;
    return "[REDACTED:ip]";
  });

  return { text: out, count };
}
