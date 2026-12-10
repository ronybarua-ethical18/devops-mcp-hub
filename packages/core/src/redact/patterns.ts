// Regex tables for the secret redactor: known token formats, secret-named assignments, entropy runs.
// Every pattern is linear-time (anchored on a prefix or a lookbehind) so a huge log line cannot stall it.

/** A known token format. `replace` receives the match and capture group 1 (if any). */
export interface KnownPattern {
  kind: string;
  regex: RegExp;
  replace: (match: string, group1: string | undefined) => string;
}

const token = (kind: string) => `[REDACTED:${kind}]`;
const whole = (kind: string) => () => token(kind);

/** Known formats, run in this order before the assignment and entropy rules. */
export const KNOWN_PATTERNS: readonly KnownPattern[] = [
  { kind: "github_token", regex: /\bgh[pousr]_[A-Za-z0-9]{20,}/g, replace: whole("github_token") },
  {
    kind: "github_token",
    regex: /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
    replace: whole("github_token"),
  },
  {
    kind: "sentry_token",
    regex: /\bsntry[su]_[A-Za-z0-9+/=_-]{20,}/g,
    replace: whole("sentry_token"),
  },
  { kind: "aws_key", regex: /\bAKIA[0-9A-Z]{16}/g, replace: whole("aws_key") },
  {
    kind: "stripe_key",
    regex: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
    replace: whole("stripe_key"),
  },
  { kind: "slack_token", regex: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, replace: whole("slack_token") },
  { kind: "api_key", regex: /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/g, replace: whole("api_key") },
  {
    kind: "jwt",
    // Lookbehind: a failed match cannot restart inside the same run ("-eyJ-eyJ..." stays linear).
    regex: /(?<![\w-])eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g,
    replace: whole("jwt"),
  },
  {
    // Keeps the original word (any case) and redacts the token.
    kind: "bearer",
    regex: /\b(Bearer[ \t]+)[A-Za-z0-9._~+/=-]{16,}/gi,
    replace: (_match, g1) => `${g1 ?? ""}${token("bearer")}`,
  },
  {
    // Basic auth is base64 of user:pass. Plain words ("Basic authentication") are kept: a real
    // credential has a digit or base64 symbol, or an upper-case letter after the first character.
    kind: "basic_auth",
    regex: /\b(Basic[ \t]+)[A-Za-z0-9+/]{6,}={0,2}/gi,
    replace: (match, g1) => {
      const credential = match.slice((g1 ?? "").length);
      return /[0-9+/=]|.[A-Z]/.test(credential) ? `${g1 ?? ""}${token("basic_auth")}` : match;
    },
  },
  {
    // Keeps scheme, user and the "@"; the user may be empty (redis://:pw@host). The password runs to
    // the last "@" before the host, so "p@ss" leaves no fragment. The lookahead skips redacted ones.
    kind: "url_password",
    regex: /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:)(?!\[REDACTED:)[^\s/]+@/gi,
    replace: (_match, g1) => `${g1 ?? ""}${token("url_password")}@`,
  },
];

/**
 * Names whose value is a secret. "_KEY"/"-KEY" at the end catches ENCRYPTION_KEY, MASTER_KEY and
 * the like: their values are often 64 hex characters, which the entropy pass cannot tell from a
 * SHA-256 digest. A bare "key" is not enough on its own ("cache key: ..." is common build output).
 */
export const SECRET_NAME =
  /(SECRET|TOKEN|PASSWORD|PASSWD|API[_-]?KEY|[_-]KEY$|PRIVATE|CREDENTIAL|DATABASE_URL|_DSN)/i;

/**
 * The start of an assignment: NAME followed by a separator ("=", ":", with optional quotes and
 * escaping backslashes around the name, e.g. "NAME": or \\\"NAME\\\":), or by spaces alone, which
 * scan.ts accepts only for a "--flag". Group 1 is the name, group 2 the separator. The value is
 * scanned by hand in scan.ts, because a regex over a huge value would recurse. The lookbehind
 * starts a match only at the beginning of a name, which keeps it linear.
 */
export const ASSIGNMENT_HEAD = /(?<![\w-])([\w-]+)(\\*["']?[ \t]*[=:][ \t]*|[ \t]+)/g;

/** Subresource Integrity strings (they may contain "/"); the entropy scan keeps them whole. */
export const INTEGRITY_PREFIX = /^sha(?:1|256|384|512)-/;

export const HEX_SHA = /^[0-9a-f]{7,40}$/i;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const KEEP_PREFIX = /^(?:dpl_|prj_|team_|sha512-|sha384-|sha256-|sha1-)/;

export const MIN_ENTROPY_LENGTH = 24;
export const MIN_ENTROPY_BITS = 4.0;
/** Cap on the entropy a "/"-joined value needs (below the cap the bar is log2(length) - 0.7). */
export const SLASH_MAX_ENTROPY_BITS = 4.5;

/**
 * The cut marker the Vercel service appends to a line it cut (`capText` in core/src/vercel/input.ts),
 * matched only at the end of a line. A secret-named value stops before it, so the marker survives.
 */
export const TRUNCATION_MARKER_AT_END = /\[truncated: [0-9]{1,16} more characters\]$/;
/** Longest possible marker: the tail slice that TRUNCATION_MARKER_AT_END is tested on. */
export const TRUNCATION_MARKER_MAX_LENGTH = 48;
