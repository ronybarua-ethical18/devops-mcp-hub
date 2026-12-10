// Checks the link each Activity row uses to open its trace: the id goes in ?trace=, escaped,
// so any id the hub records reaches getTrace unchanged.
import { describe, expect, it } from "vitest";
import { traceHref } from "@/lib/trace-href";

describe("traceHref", () => {
  it("puts the trace id in the query", () => {
    expect(traceHref("tr_5c19e2")).toBe("/activity?trace=tr_5c19e2");
  });

  it("escapes characters that would break the URL", () => {
    expect(traceHref("a b&c")).toBe("/activity?trace=a%20b%26c");
  });
});
