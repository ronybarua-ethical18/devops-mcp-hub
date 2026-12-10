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
  SLASH_MAX_ENTROPY_BITS,
  TRUNCATION_MARKER_AT_END,
  TRUNCATION_MARKER_MAX_LENGTH,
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
 * A value never runs into a cut marker at the end of its line ("[truncated: N more characters]"),
 * so the marker survives whole after the value before it is redacted.
 */
export function redactAssignments(text: string, onReplace: () => void): string {
  const head = new RegExp(ASSIGNMENT_HEAD.source, "g");
  const n = text.length;
  const parts: string[] = [];
  let copied = 0;
  let lineEnd = -1; // cached end of the current line (monotone, so the scan stays linear)
  let limit = -1; // where a value on that line must stop: the start of a cut marker, or lineEnd
  const lineOf = (start: number) => {
    if (lineEnd >= start) return;
    const nl = text.indexOf("\n", start);
    lineEnd = nl === -1 ? n : nl;
    // One bounded test per line: the marker can only sit at the very end of it.
    const tail = text.slice(Math.max(0, lineEnd - TRUNCATION_MARKER_MAX_LENGTH), lineEnd);
    const marker = TRUNCATION_MARKER_AT_END.exec(tail);
    limit = marker === null ? lineEnd : lineEnd - marker[0].length;
  };

  let m: RegExpExecArray | null;
  while ((m = head.exec(text)) !== null) {
    const name = m[1] ?? "";
    const sepEnd = m.index + m[0].length;
    // Spaces alone separate a value only after a CLI flag ("--password hunter2"), and the value
    // is never the next flag ("--password --host").
    const spaced = !/[=:]/.test(m[2] ?? "");
    if (spaced && (!name.startsWith("--") || text[sepEnd] === "-")) continue;
    if (!SECRET_NAME.test(name)) continue;

    let p = sepEnd;
    while (p < n && text.charCodeAt(p) === 92) p++;
    const quote = p < n ? text[p] : undefined;
    const quoted = quote === '"' || quote === "'";

    let start: number;
    let end: number;
    if (quoted) {
      start = p + 1;
      lineOf(start);
      // Stop before a cut marker that ends this line (a value cannot open inside one).
      const stop = start <= limit ? limit : lineEnd;
      // One forward pass to the end of the line: each character is visited once.
      // Escaped opening (\\" with e backslashes): the closer is e backslashes then the quote; a
      // different backslash count is content. Plain opening: backslash escapes the next character,
      // and in a single-quoted (YAML) value a doubled '' is an escaped quote.
      const e = p - sepEnd;
      let k = start;
      end = stop;
      while (k < stop) {
        const code = text.charCodeAt(k);
        if (code === 92) {
          let r = 0;
          while (k + r < stop && text.charCodeAt(k + r) === 92) r++;
          if (e > 0) {
            if (r === e && k + r < stop && text[k + r] === quote) {
              end = k;
              break;
            }
            k += r + (k + r < stop && text[k + r] === quote ? 1 : 0);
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
      end = Math.min(end, stop);
    } else {
      start = sepEnd;
      end = start;
      lineOf(start);
      const stop = start <= limit ? limit : lineEnd;
      while (end < stop && !isSpace(text.charCodeAt(end))) end++;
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

function isSpanChar(code: number): boolean {
  return code === 47 || isRunChar(code); // a run character or "/"
}

function isLower(code: number): boolean {
  return code >= 97 && code <= 122;
}

function isLetter(code: number): boolean {
  return isLower(code) || (code >= 65 && code <= 90);
}

/**
 * True if some "/"-separated segment of `value` is a lower-case word of three or more characters
 * ("src", "node_modules", "chunks"). An empty segment is not a signal: base64 can start or end
 * with "/" or hold "//". One pass, no allocation.
 */
function hasPathSegment(value: string): boolean {
  let segStart = 0;
  for (let k = 0; k <= value.length; k++) {
    if (k < value.length && value.charCodeAt(k) !== 47) continue;
    const len = k - segStart;
    if (len >= 3 && isLower(value.charCodeAt(segStart)) && isLower(value.charCodeAt(k - 1))) {
      let word = true;
      for (let q = segStart + 1; q < k - 1; q++) {
        const c = value.charCodeAt(q);
        if (!isLower(c) && c !== 95 && c !== 45) {
          word = false;
          break;
        }
      }
      if (word) return true;
    }
    segStart = k + 1;
  }
  return false;
}

/**
 * A "/"-joined value reads like a path, URL or domain path: it follows a "." ("example.com/api"),
 * ends in a file extension ("dist/server.js") or has a lower-case word segment. A leading "/" is
 * not enough on its own (base64 can start with "/"); real absolute paths have a word segment.
 */
function looksLikePath(value: string, before: number, after: number, next: number): boolean {
  if (before === 46) return true;
  if (after === 46 && isLetter(next)) return true;
  return hasPathSegment(value);
}

/**
 * Judges a "/"-joined value that is not path-like as one string, so standard base64 is not split
 * at "/" into pieces too short to judge. It needs upper case, lower case and a digit, and an
 * entropy close to the most its length allows (log2(length) - 0.7, capped at
 * SLASH_MAX_ENTROPY_BITS), so slash-separated words and version strings are kept.
 */
function looksRandomSlashed(value: string): boolean {
  if (value.length < MIN_ENTROPY_LENGTH) return false;
  if (KEEP_PREFIX.test(value)) return false;
  if (!/[A-Z]/.test(value) || !/[a-z]/.test(value) || !/[0-9]/.test(value)) return false;
  const needed = Math.min(SLASH_MAX_ENTROPY_BITS, Math.log2(value.length) - 0.7);
  return shannonEntropy(value) >= needed;
}

/** True if text[i, j) has no upper-case letter (a content hash in a file name, not base64). */
function hasNoUpper(text: string, i: number, j: number): boolean {
  for (let k = i; k < j; k++) {
    const c = text.charCodeAt(k);
    if (c >= 65 && c <= 90) return false;
  }
  return true;
}

/**
 * Redacts runs of [A-Za-z0-9+_=-] that look random. "NAME=value" is one run because "=" is in the
 * class: only the value is judged and the name is kept (a remainder of only "=" is base64 padding,
 * so the whole run is judged). A run whose value starts with an SRI prefix is extended over "/"
 * so the whole integrity string is kept.
 *
 * Runs joined by "/" form a span. A span that does not look like a path is first judged as one
 * value (standard base64 contains "/"); if that keeps it, each run is judged on its own as before.
 * In a path-like span, a lower-case file name before its extension ("chunks/abc123....js") is kept.
 */
export function redactEntropyRuns(text: string, onReplace: () => void): string {
  const n = text.length;
  const parts: string[] = [];
  let copied = 0;
  let nextEq = text.indexOf("=");

  // Start of the value in the run [i, j): after "NAME=" when the run is an assignment.
  // NAME starts with a letter or "_" and has no "+".
  // `end` (default j) is where the value may run to: a span's "NAME=" can be followed by "/".
  const valueStartOf = (i: number, j: number, end = j): number => {
    if (nextEq !== -1 && nextEq < i) nextEq = text.indexOf("=", i); // cached: stays linear
    const eq = nextEq;
    if (eq === -1 || eq >= j || eq <= i || /[0-9+-]/.test(text[i] ?? "")) return i;
    for (let k = i; k < eq; k++) if (text.charCodeAt(k) === 43) return i;
    let rest = eq + 1;
    while (rest < end && text.charCodeAt(rest) === 61) rest++;
    return rest < end ? eq + 1 : i;
  };

  let i = 0;
  while (i < n) {
    if (!isSpanChar(text.charCodeAt(i))) {
      i++;
      continue;
    }
    // The span [i, spanEnd) of run characters and "/". Every index is visited a fixed number of
    // times: once here, once per whole-span check, once in the per-run loop below.
    let spanEnd = i;
    let firstSlash = -1;
    while (spanEnd < n && isSpanChar(text.charCodeAt(spanEnd))) {
      if (firstSlash === -1 && text.charCodeAt(spanEnd) === 47) firstSlash = spanEnd;
      spanEnd++;
    }

    let pathLike = false;
    if (firstSlash !== -1) {
      const valueStart = firstSlash > i ? valueStartOf(i, firstSlash, spanEnd) : i;
      const value = text.slice(valueStart, spanEnd);
      pathLike = looksLikePath(
        value,
        valueStart > 0 ? text.charCodeAt(valueStart - 1) : -1,
        spanEnd < n ? text.charCodeAt(spanEnd) : -1,
        spanEnd + 1 < n ? text.charCodeAt(spanEnd + 1) : -1,
      );
      if (
        !pathLike &&
        !INTEGRITY_PREFIX.test(text.slice(valueStart, valueStart + 8)) &&
        looksRandomSlashed(value)
      ) {
        onReplace();
        parts.push(text.slice(copied, valueStart), "[REDACTED:high_entropy]");
        copied = spanEnd;
        i = spanEnd;
        continue;
      }
    }
    // A file name with an extension right after the span ("chunks/<hash>.js").
    const fileNameAtEnd =
      pathLike &&
      spanEnd + 1 < n &&
      text.charCodeAt(spanEnd) === 46 &&
      isLetter(text.charCodeAt(spanEnd + 1));

    // Judge each run of the span on its own.
    while (i < spanEnd) {
      if (!isRunChar(text.charCodeAt(i))) {
        i++;
        continue;
      }
      let j = i + 1;
      while (j < spanEnd && isRunChar(text.charCodeAt(j))) j++;
      const valueStart = valueStartOf(i, j);
      if (INTEGRITY_PREFIX.test(text.slice(valueStart, valueStart + 8))) {
        while (j < spanEnd && isIntegrityChar(text.charCodeAt(j))) j++;
        i = j;
        continue;
      }
      if (fileNameAtEnd && j === spanEnd && i > 0 && text.charCodeAt(i - 1) === 47) {
        if (hasNoUpper(text, i, j)) {
          i = j;
          continue;
        }
      }
      const value = text.slice(valueStart, j);
      if (looksRandom(value)) {
        onReplace();
        parts.push(text.slice(copied, valueStart), "[REDACTED:high_entropy]");
        copied = j;
      }
      i = j;
    }
  }
  if (copied === 0) return text;
  parts.push(text.slice(copied));
  return parts.join("");
}
