// Tests for redactPii and scrubText: emails, IP addresses, cookies and auth headers are replaced, lookalikes stay.
// Fixtures are made-up people and documentation-range addresses (RFC 5737 / RFC 3849), never real ones.

import { describe, expect, it } from "vitest";
import { redactPii, scrubText } from "../src/index.js";

describe("redactPii", () => {
  const cases: Array<[string, string, string]> = [
    ["authorization", "Authorization: Basic dXNlcjpwYXNz", "dXNlcjpwYXNz"],
    ["authorization", '"authorization": "Bearer abc.def"', "abc.def"],
    ["authorization", "proxy-authorization: Digest x=1", "Digest x=1"],
    ["cookie", "Cookie: session=abc123; theme=dark", "session=abc123"],
    ["cookie", "set-cookie: sid=9f8e; HttpOnly", "sid=9f8e"],
    ["cookie", '{"Cookie":"sid=xyz"}', "sid=xyz"],
    ["email", "user jane.doe+test@example.co.uk failed", "jane.doe+test@example.co.uk"],
    ["ip", "from 192.0.2.44 at login", "192.0.2.44"],
    ["ip", "client 2001:db8:85a3:0:0:8a2e:370:7334 refused", "2001:db8:85a3:0:0:8a2e:370:7334"],
    ["ip", "peer 2001:db8::8a2e:7334 reset", "2001:db8::8a2e:7334"],
  ];
  it.each(cases)("redacts %s in %j", (kind, input, value) => {
    const out = redactPii(input);
    expect(out.text).toContain(`[REDACTED:${kind}]`);
    expect(out.text).not.toContain(value);
    expect(out.count).toBe(1);
  });

  it("keeps the header name so the trace stays readable", () => {
    expect(redactPii("Cookie: a=b").text).toBe("Cookie: [REDACTED:cookie]");
    expect(redactPii('"authorization": "Basic x"').text).toBe(
      '"authorization": "[REDACTED:authorization]"',
    );
  });

  const lookalikes = [
    "std::vector<int> v;",
    "a::b::c",
    "at 12:30:45 UTC",
    "node 18.17.0",
    "installed @scope/pkg@1.2.3",
    "foo@1.2.3",
    "1.2.3.4.5",
    "999.1.1.1",
    "commit 3f2a9b1c7d8e4f6a0b1c2d3e4f5a6b7c8d9e0f1a",
    "id 123e4567-e89b-12d3-a456-426614174000",
    "at /app/src/index.ts:12:5",
    "cookieJar.get(name)",
    "the authorization step failed",
  ];
  it.each(lookalikes)("keeps %j", (input) => {
    expect(redactPii(input)).toEqual({ text: input, count: 0 });
  });

  it("fails closed when the input cannot be processed", () => {
    expect(redactPii(null as unknown as string)).toEqual({
      text: "[REDACTED:unprocessable]",
      count: 1,
    });
  });
});

describe("scrubText", () => {
  it("a cookie whose first value is a JWT is redacted whole, not only the JWT", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlc2lnbmF0dXJl";
    const out = scrubText(`Cookie: ${jwt}; uid=12345; name=jane`).text;
    expect(out).not.toContain("uid=12345");
    expect(out).not.toContain("name=jane");
    expect(out).toContain("Cookie: ");
  });

  const otherForms: Array<[string, string]> = [
    ["Python dict repr", "{'Cookie': 'sessionid=abc123def', 'Host': 'x'}"],
    ["Sentry pair list", '[["Cookie", "sessionid=abc123def"], ["Host", "x"]]'],
    ["Ruby hash", '{"Cookie" => "sessionid=abc123def"}'],
    ["form style", "cookie=sessionid=abc123def"],
    ["Python auth repr", "{'Authorization': 'Token abc123def'}"],
  ];
  it.each(otherForms)("%s: the header value is redacted", (_name, input) => {
    expect(scrubText(input).text).not.toContain("abc123def");
  });

  it("scrubbing the other forms twice changes nothing more", () => {
    for (const [, input] of otherForms) {
      const once = scrubText(input);
      expect(scrubText(once.text)).toEqual({ text: once.text, count: 0 });
    }
  });

  it("redacts secrets and personal data and sums the counts", () => {
    const out = scrubText("TOKEN=abc123 user a@b.io from 10.0.0.5");
    expect(out.count).toBe(3);
    for (const value of ["abc123", "a@b.io", "10.0.0.5"]) expect(out.text).not.toContain(value);
  });

  it("is idempotent", () => {
    const inputs = [
      "Cookie: a=b\nAuthorization: Basic x",
      "mail jane@example.com from 192.0.2.1 and 2001:db8::1:2",
      "API_KEY=" + "ab12".repeat(10),
    ];
    for (const input of inputs) expect(scrubText(scrubText(input).text).count).toBe(0);
  });
});

describe("redactPii performance", () => {
  const MB2 = 2 * 1024 * 1024;
  const rep = (unit: string) => unit.repeat(Math.floor(MB2 / unit.length));
  const adversarial: Array<[string, string]> = [
    ["letters", "a".repeat(MB2)],
    ["at signs", rep("a@")],
    ["dotted numbers", rep("1.")],
    ["colons", rep("a:")],
    ["hex colons", rep("ab:")],
    ["almost emails", rep("a.b@c")],
    ["header names", rep("Cookie")],
    ["unclosed quoted cookies", rep("cookie='")],
    ["unclosed quoted pairs", rep(`"cookie", "`)],
    ["arrow separators", rep("Cookie => ")],
  ];
  const best = (input: string) => {
    let min = Infinity;
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      redactPii(input);
      min = Math.min(min, performance.now() - start);
    }
    return min;
  };
  it.each(adversarial)("stays linear on adversarial input: %s", (_name, input) => {
    const tHalf = best(input.slice(0, input.length / 2));
    const tFull = best(input);
    expect(tFull).toBeLessThanOrEqual(3 * tHalf + 60);
    expect(tFull).toBeLessThan(1000);
  });
});
