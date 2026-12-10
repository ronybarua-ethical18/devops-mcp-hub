// Tests for boundEvent: the output bounds on a Sentry event (exceptions, frames, context, tags, text length)
// and that every kept string is scrubbed of secrets and personal data.

import { describe, expect, it } from "vitest";
import type { SentryEvent, SentryFrame } from "@hub/integrations";
import { boundEvent, MAX_EXCEPTIONS, MAX_FRAMES, MAX_TAGS, MAX_VALUE_CHARS } from "../src/index.js";
import { event } from "./sentry-fakes.js";

function frame(n: number, inApp = false): SentryFrame {
  return {
    filename: `f${n}.ts`,
    function: `fn${n}`,
    module: null,
    lineNo: 100,
    colNo: 1,
    inApp,
    context: Array.from({ length: 1000 }, (_, k): [number, string] => [k, `line ${k}`]),
  };
}

describe("boundEvent", () => {
  it("scrubs before cutting: an email or IP across the cut point leaves no fragment", () => {
    // Pad so the cut falls inside the address: "…jane.doe@ex" | "ample.com" and "…192.0.2" | ".44".
    const email = "x".repeat(MAX_VALUE_CHARS - 12) + " jane.doe@example.com tail";
    const ip = "y".repeat(MAX_VALUE_CHARS - 9) + " 192.0.2.44 tail";
    const exceptions = [
      { type: "E", value: email, frames: [] },
      { type: "E", value: ip, frames: [] },
    ];
    const { event: out } = boundEvent(event({ exceptions }));
    const text = JSON.stringify(out);
    expect(text).not.toContain("jane.doe");
    expect(text).not.toContain("192.0.2");
    expect(out.exceptions.every((e) => (e.value ?? "").length <= MAX_VALUE_CHARS + 64)).toBe(true);
  });

  it("keeps the last 5 exceptions and the innermost 50 frames, and counts what it dropped", () => {
    const exceptions = Array.from({ length: 10 }, (_, k) => ({
      type: `E${k}`,
      value: "v",
      frames: Array.from({ length: 500 }, (_, n) => frame(n)),
    }));
    const { event: out } = boundEvent(event({ exceptions }));
    expect(out.exceptions).toHaveLength(MAX_EXCEPTIONS);
    expect(out.exceptionsOmitted).toBe(5);
    expect(out.exceptions.map((e) => e.type)).toEqual(["E5", "E6", "E7", "E8", "E9"]);
    const frames = out.exceptions[0]?.frames ?? [];
    expect(frames).toHaveLength(MAX_FRAMES);
    expect(out.exceptions[0]?.framesOmitted).toBe(450);
    expect(frames[0]?.filename).toBe("f450.ts");
    expect(frames.at(-1)?.filename).toBe("f499.ts");
  });

  it("keeps context only for in-app frames, the frame's line ± 2, as 'n: text'", () => {
    const exceptions = [{ type: "E", value: "v", frames: [frame(1, false), frame(2, true)] }];
    const { event: out } = boundEvent(event({ exceptions }));
    const [vendor, app] = out.exceptions[0]?.frames ?? [];
    expect(vendor?.context).toEqual([]);
    expect(app?.context).toEqual([
      "98: line 98",
      "99: line 99",
      "100: line 100",
      "101: line 101",
      "102: line 102",
    ]);
  });

  it("drops personal-data tag keys first, then keeps at most 30 tags", () => {
    const tags = [
      { key: "user.email", value: "x" },
      { key: "ip", value: "x" },
      { key: "URL", value: "x" },
      { key: "server_name", value: "x" },
      ...Array.from({ length: 200 }, (_, k) => ({ key: `t${k}`, value: `v${k}` })),
    ];
    const { event: out } = boundEvent(event({ tags }));
    expect(out.tags).toHaveLength(MAX_TAGS);
    expect(out.tagsOmitted).toBe(170);
    expect(out.tags[0]).toEqual({ key: "t0", value: "v0" });
    expect(out.tags.some((t) => ["user.email", "ip", "URL", "server_name"].includes(t.key))).toBe(
      false,
    );
  });

  it("cuts a 2 MB exception value to the cap plus the cut marker", () => {
    const exceptions = [{ type: "E", value: "x ".repeat(1_000_000), frames: [] }];
    const { event: out } = boundEvent(event({ exceptions }));
    const value = out.exceptions[0]?.value ?? "";
    expect(value.startsWith("x x")).toBe(true);
    expect(value).toContain("[truncated: ");
    expect(value.length).toBeLessThan(MAX_VALUE_CHARS + 60);
  });

  it("scrubs every kept string and counts the redactions", () => {
    const e: SentryEvent = event({
      message: "login by jane@example.com from 192.0.2.4",
      tags: [{ key: "note", value: "Cookie: sid=abc" }],
      exceptions: [
        {
          type: "AuthError",
          value: "bad token ghp_" + "a1".repeat(18),
          frames: [
            {
              filename: "app.ts",
              function: "login",
              module: null,
              lineNo: 3,
              colNo: 1,
              inApp: true,
              context: [[3, "headers: { Authorization: Basic dXNlcjpwYXNz }"]],
            },
          ],
        },
      ],
    });
    const { event: out, redactions } = boundEvent(e);
    const text = JSON.stringify(out);
    for (const leaked of ["jane@example.com", "192.0.2.4", "sid=abc", "dXNlcjpwYXNz", "a1a1a1"]) {
      expect(text).not.toContain(leaked);
    }
    expect(redactions).toBeGreaterThanOrEqual(5);
  });

  it("keeps the release (a commit SHA) readable", () => {
    const { event: out } = boundEvent(
      event({ release: "3f2a9b1c7d8e4f6a0b1c2d3e4f5a6b7c8d9e0f1a" }),
    );
    expect(out.release).toBe("3f2a9b1c7d8e4f6a0b1c2d3e4f5a6b7c8d9e0f1a");
  });
});
