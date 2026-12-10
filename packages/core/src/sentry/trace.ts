// Bounds a Sentry event for output: last exceptions, innermost frames, in-app context only, a few tags, short text.
// Every kept string is cut, then scrubbed of secrets and personal data (scrubText); the count is returned.

import type { SentryEvent, SentryFrame } from "@hub/integrations";
import { scrubText } from "../redact/index.js";
import { capText } from "../vercel/input.js";

export const MAX_EXCEPTIONS = 5;
export const MAX_FRAMES = 50;
export const CONTEXT_RADIUS = 2;
export const MAX_TAGS = 30;
/** Exception values and messages. */
export const MAX_VALUE_CHARS = 2000;
/** Titles. */
export const MAX_TITLE_CHARS = 500;
/** Frame fields, context lines, tags, release and environment. */
export const MAX_SHORT_CHARS = 300;
/** Tags that carry personal data or request URLs: dropped, never shown. */
export const DROPPED_TAG_KEYS: ReadonlySet<string> = new Set([
  "user",
  "user.id",
  "user.email",
  "user.ip",
  "user.username",
  "ip",
  "ip_address",
  "url",
  "server_name",
  "transaction",
]);

export interface BoundedFrame {
  filename: string | null;
  function: string | null;
  module: string | null;
  lineNo: number | null;
  colNo: number | null;
  inApp: boolean;
  /** The frame's line ± 2, as "n: text"; in-app frames only. */
  context: string[];
}

export interface BoundedException {
  type: string | null;
  value: string | null;
  frames: BoundedFrame[];
  framesOmitted: number;
}

export interface BoundedEvent {
  release: string | null;
  environment: string | null;
  message: string | null;
  exceptions: BoundedException[];
  exceptionsOmitted: number;
  tags: Array<{ key: string; value: string }>;
  tagsOmitted: number;
}

/**
 * Counts redactions across one call. `text` scrubs the whole value, then cuts it: cutting first could split an
 * email or address at the cut and leave a fragment no pattern matches. The scrubber is linear, so this stays cheap.
 */
export class Scrubber {
  count = 0;

  text(value: string | null, max: number): string | null {
    if (value === null) return null;
    const out = scrubText(value);
    this.count += out.count;
    return capText(out.text, max);
  }

  must(value: string, max: number): string {
    return this.text(value, max) ?? "";
  }
}

function boundFrame(frame: SentryFrame, s: Scrubber): BoundedFrame {
  const { lineNo } = frame;
  const context =
    frame.inApp && lineNo !== null
      ? frame.context
          .filter(([n]) => Math.abs(n - lineNo) <= CONTEXT_RADIUS)
          .map(([n, text]) => `${n}: ${s.must(text, MAX_SHORT_CHARS)}`)
      : [];
  return {
    filename: s.text(frame.filename, MAX_SHORT_CHARS),
    function: s.text(frame.function, MAX_SHORT_CHARS),
    module: s.text(frame.module, MAX_SHORT_CHARS),
    lineNo,
    colNo: frame.colNo,
    inApp: frame.inApp,
    context,
  };
}

/** Bounds and scrubs one event with a fresh scrubber. */
export function boundEvent(event: SentryEvent): { event: BoundedEvent; redactions: number } {
  const s = new Scrubber();
  const bounded = boundEventWith(event, s);
  return { event: bounded, redactions: s.count };
}

export function boundEventWith(event: SentryEvent, s: Scrubber): BoundedEvent {
  const exceptions = event.exceptions.slice(-MAX_EXCEPTIONS).map((e) => {
    const frames = e.frames.slice(-MAX_FRAMES);
    return {
      type: s.text(e.type, MAX_SHORT_CHARS),
      value: s.text(e.value, MAX_VALUE_CHARS),
      frames: frames.map((f) => boundFrame(f, s)),
      framesOmitted: e.frames.length - frames.length,
    };
  });
  const allowedTags = event.tags.filter((t) => !DROPPED_TAG_KEYS.has(t.key.toLowerCase()));
  const tags = allowedTags.slice(0, MAX_TAGS).map((t) => ({
    key: s.must(t.key, MAX_SHORT_CHARS),
    value: s.must(t.value, MAX_SHORT_CHARS),
  }));
  return {
    release: s.text(event.release, MAX_SHORT_CHARS),
    environment: s.text(event.environment, MAX_SHORT_CHARS),
    message: s.text(event.message, MAX_VALUE_CHARS),
    exceptions,
    exceptionsOmitted: event.exceptions.length - exceptions.length,
    tags,
    tagsOmitted: allowedTags.length - tags.length,
  };
}
