// Hand-written scans for secret-named assignments and high-entropy runs.
// Regexes that grow a backtrack stack per character throw on multi-megabyte input, so values are walked by index.

import { shannonEntropy } from "./entropy.js";
import {
  ASSIGNMENT_HEAD,
  HEX_SHA,
  INTEGRITY_PREFIX,
  KEEP_PREFIX,
  MIN_ENTROPY_BITS,
  MIN_ENTROPY_LENGTH,
  SECRET_NAME,
  UUID,
} from "./patterns.js";

const REDACTED_MARK = "[REDACTED:";

function isSpace(code: number): boolean {
  return code === 32 || (code >= 9 && code <= 13) || code === 160 || code === 0xfeff;
}

/**
 * Redacts the value of every secret-named assignment. Values are one of: quoted (to the closing
 * quote on the same line, honouring backslash escapes), escaped-quoted as in serialized JSON
 * (\"v\" or \\\"v\\\", to the same escaped closing quote), or unquoted (to whitespace).
 */
export function redactAssignments(text: string, onReplace: () => void): string {
  const head = new RegExp(ASSIGNMENT_HEAD.source, "g");
  const n = text.length;
  const parts: string[] = [];
  let copied = 0;
  let lineEnd = -1; // cached end of the current line (monotone, so the scan stays linear)

  let m: RegExpExecArray | null;
  while ((m = head.exec(text)) !== null) {
    const name = m[1] ?? "";
    if (!SECRET_NAME.test(name)) continue;
    const sepEnd = m.index + m[0].length;

    let p = sepEnd;
    while (p < n && text.charCodeAt(p) === 92) p++;
    const quote = p < n ? text[p] : undefined;
    const quoted = quote === '"' || quote === "'";

    let start: number;
    let end: number;
    if (quoted) {
      start = p + 1;
      if (lineEnd < start) {
        const nl = text.indexOf("\n", start);
        lineEnd = nl === -1 ? n : nl;
      }
      // One forward pass to the end of the line: each character is visited once.
      // Escaped opening (\\" with e backslashes): the closer is e backslashes then the quote; a
      // different backslash count is content. Plain opening: backslash escapes the next character,
      // and in a single-quoted (YAML) value a doubled '' is an escaped quote.
      const e = p - sepEnd;
      let k = start;
      end = lineEnd;
      while (k < lineEnd) {
        const code = text.charCodeAt(k);
        if (code === 92) {
          let r = 0;
          while (k + r < lineEnd && text.charCodeAt(k + r) === 92) r++;
          if (e > 0) {
            if (r === e && k + r < lineEnd && text[k + r] === quote) {
              end = k;
              break;
            }
            k += r + (k + r < lineEnd && text[k + r] === quote ? 1 : 0);
          } else {
            k += r % 2 === 1 ? r + 1 : r; // an odd run escapes the character after it
          }
        } else if (e === 0 && text[k] === quote) {
          if (quote === "'" && text[k + 1] === "'") {
            k += 2;
            continue;
          }
          end = k;
          break;
        } else {
          k++;
        }
      }
      end = Math.min(end, lineEnd);
    } else {
      start = sepEnd;
      end = start;
      while (end < n && !isSpace(text.charCodeAt(end))) end++;
    }

    const value = text.slice(start, end);
    head.lastIndex = Math.max(end, m.index + m[0].length);
    if (value === "" || value.startsWith(REDACTED_MARK)) continue;
    if (!value.includes(REDACTED_MARK)) onReplace();
    parts.push(text.slice(copied, start), "[REDACTED:secret_value]");
    copied = end;
  }
  if (copied === 0) return text;
  parts.push(text.slice(copied));
  return parts.join("");
}

function looksRandom(run: string): boolean {
  if (run.length < MIN_ENTROPY_LENGTH) return false;
  if (KEEP_PREFIX.test(run) || HEX_SHA.test(run) || UUID.test(run)) return false;
  if (!/[A-Za-z]/.test(run) || !/[0-9]/.test(run)) return false;
  return shannonEntropy(run) >= MIN_ENTROPY_BITS;
}

function isRunChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 43 || // +
    code === 95 || // _
    code === 61 || // =
    code === 45 // -
  );
}

function isIntegrityChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 43 ||
    code === 47 ||
    code === 61
  );
}

/**
 * Redacts runs of [A-Za-z0-9+_=-] that look random. "NAME=value" is one run because "=" is in the
 * class: only the value is judged and the name is kept (a remainder of only "=" is base64 padding,
 * so the whole run is judged). A run whose value starts with an SRI prefix is extended over "/"
 * so the whole integrity string is kept.
 */
export function redactEntropyRuns(text: string, onReplace: () => void): string {
  const n = text.length;
  const parts: string[] = [];
  let copied = 0;
  let i = 0;
  let nextEq = text.indexOf("=");
  while (i < n) {
    if (!isRunChar(text.charCodeAt(i))) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < n && isRunChar(text.charCodeAt(j))) j++;

    // Split "NAME=value": NAME starts with a letter or "_" and has no "+".
    let valueStart = i;
    if (nextEq !== -1 && nextEq < i) nextEq = text.indexOf("=", i); // cached: stays linear
    const eq = nextEq;
    if (eq !== -1 && eq < j && eq > i && !/[0-9+-]/.test(text[i] ?? "")) {
      let nameOk = true;
      for (let k = i; k < eq; k++) {
        if (text.charCodeAt(k) === 43) {
          nameOk = false;
          break;
        }
      }
      let rest = eq + 1;
      while (rest < j && text.charCodeAt(rest) === 61) rest++;
      if (nameOk && rest < j) valueStart = eq + 1;
    }

    if (INTEGRITY_PREFIX.test(text.slice(valueStart, valueStart + 8))) {
      while (j < n && isIntegrityChar(text.charCodeAt(j))) j++;
      i = j;
      continue;
    }
    const value = text.slice(valueStart, j);
    if (looksRandom(value)) {
      onReplace();
      parts.push(text.slice(copied, valueStart), "[REDACTED:high_entropy]");
      copied = j;
    }
    i = j;
  }
  if (copied === 0) return text;
  parts.push(text.slice(copied));
  return parts.join("");
}
