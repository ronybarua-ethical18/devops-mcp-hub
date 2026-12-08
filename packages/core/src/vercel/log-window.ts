// Picks the part of a build log worth showing: the last 200 lines, plus a window around the first error line.
// Pure: lines in, lines out; it never changes a line (cutting and redacting happen before it).

export const TAIL_LINES = 200;
export const WINDOW_BEFORE = 10;
export const WINDOW_AFTER = 40;

// The brief's /\b(error|failed|ERR!|exited with)\b/i, except that "ERR!" needs no word boundary after
// the "!": with one, "npm ERR! code 1" would never match.
const ERROR_LINE = /\b(?:error|failed|exited with)\b|\bERR!/i;

/**
 * The last TAIL_LINES lines, and the lines from WINDOW_BEFORE before to WINDOW_AFTER after the first
 * error line. The window is null when there is no error line or it is already in the tail, and it stops
 * where the tail starts, so no line is returned twice.
 */
export function excerpt(lines: string[]): {
  tail: string[];
  errorWindow: { start: number; lines: string[] } | null;
} {
  const tailStart = Math.max(0, lines.length - TAIL_LINES);
  const tail = lines.slice(tailStart);
  const errorAt = lines.findIndex((line) => ERROR_LINE.test(line));
  if (errorAt === -1 || errorAt >= tailStart) return { tail, errorWindow: null };
  const start = Math.max(0, errorAt - WINDOW_BEFORE);
  const end = Math.min(errorAt + WINDOW_AFTER + 1, tailStart);
  return { tail, errorWindow: { start, lines: lines.slice(start, end) } };
}
