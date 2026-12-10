// Tests for redactSecrets: known token formats, secret-named assignments and high-entropy runs are replaced.
// Fixtures are obviously fake values built from pieces so they match a pattern without being a real key.

import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src/index.js";

const known: Array<[string, string]> = [
  ["github_token", "ghp_" + "a1".repeat(18)],
  ["github_token", "github_pat_" + "Ab9".repeat(10)],
  ["sentry_token", "sntrys_" + "Zy8x".repeat(8)],
  ["aws_key", "AKIA" + "ABCD1234".repeat(2)],
  ["stripe_key", "sk_test_" + "Qw3rTy9u".repeat(3)],
  ["slack_token", "xoxb-" + "1234567890-".repeat(2) + "abcdef"],
  ["api_key", "sk-ant-" + "Hj7k_Lm2-".repeat(4)],
  ["jwt", "eyJ" + "hbGciOi".repeat(3) + ".eyJ" + "zdWIiOi".repeat(3) + "." + "sig-nature_1"],
  [
    "private_key",
    "-----BEGIN PRIVATE KEY-----\nMIIBVQIBADANBgkq\nhkiG9w0BAQEFAAOC\n-----END PRIVATE KEY-----",
  ],
];

describe("redactSecrets", () => {
  it.each(known)("redacts each known format: %s", (kind, secret) => {
    const out = redactSecrets(`before ${secret} after`);
    expect(out.text).toContain(`[REDACTED:${kind}]`);
    expect(out.text).not.toContain(secret);
    expect(out.text.startsWith("before ")).toBe(true);
    expect(out.text.endsWith(" after")).toBe(true);
    expect(out.count).toBe(1);
  });

  it("keeps the word Bearer and redacts the token", () => {
    const token = "Tk4m9Xq2Lp7Vb3Nc8";
    const out = redactSecrets(`Authorization: Bearer ${token}`);
    expect(out.text).toBe("Authorization: Bearer [REDACTED:bearer]");
    expect(out.count).toBe(1);
  });

  it("keeps scheme, user and @ and redacts only the URL password", () => {
    const out = redactSecrets("connect https://deploy:hunter2pw@example.com/x");
    expect(out.text).toBe("connect https://deploy:[REDACTED:url_password]@example.com/x");
    expect(out.count).toBe(1);
  });

  it("redacts secret-named env assignments", () => {
    const text = [
      "DATABASE_URL=postgres://a:b@h/d",
      "STRIPE_SECRET_KEY=abc",
      '"apiKey": "x1y2"',
    ].join("\n");
    const out = redactSecrets(text);
    expect(out.text).not.toContain("postgres://");
    expect(out.text).not.toContain("abc");
    expect(out.text).not.toContain("x1y2");
    expect(out.text).toContain("STRIPE_SECRET_KEY=[REDACTED:secret_value]");
    expect(out.text).toContain('"apiKey": "[REDACTED:secret_value]"');
    expect(out.count).toBe(3);
  });

  it("does not count an already-redacted value again", () => {
    const out = redactSecrets("GITHUB_TOKEN=" + "ghp_" + "a1".repeat(18));
    expect(out.text).toBe("GITHUB_TOKEN=[REDACTED:github_token]");
    expect(out.count).toBe(1);
  });

  it("redacts a random 40-char value under a harmless name", () => {
    const value = "Zk3Qp9Xv2Lm8Ty5Bn7Wc4Rh6Jd1Fs0GaE2uVoI9x";
    expect(value).toHaveLength(40);
    const out = redactSecrets(`NEXT_PUBLIC_ID=${value}`);
    expect(out.text).toBe("NEXT_PUBLIC_ID=[REDACTED:high_entropy]");
    expect(out.count).toBe(1);
  });

  it("redacts a value named like a key, including 64 hex characters that the entropy pass keeps", () => {
    const hex64 = "3f9a1c7e5b2d8f4a".repeat(4);
    const text = [
      `ENCRYPTION_KEY=${hex64}`,
      `master-key: ${hex64}`,
      `"SIGNING_KEY": "${hex64}"`,
    ].join("\n");
    const out = redactSecrets(text);
    expect(out.text).not.toContain(hex64);
    expect(out.text).toBe(
      [
        "ENCRYPTION_KEY=[REDACTED:secret_value]",
        "master-key: [REDACTED:secret_value]",
        '"SIGNING_KEY": "[REDACTED:secret_value]"',
      ].join("\n"),
    );
    expect(out.count).toBe(3);
  });

  it("redacts the value after a secret-named CLI flag separated by spaces", () => {
    const out = redactSecrets(
      "mysql --password hunter2abc --host db\nvercel --token  Ab12cd34 deploy",
    );
    expect(out.text).toBe(
      "mysql --password [REDACTED:secret_value] --host db\nvercel --token  [REDACTED:secret_value] deploy",
    );
    expect(out.count).toBe(2);
  });

  it("keeps the next flag after a secret-named flag with no value, and plain words before a space", () => {
    const text = "run --password --host db\nusing token cache from previous build";
    const out = redactSecrets(text);
    expect(out.text).toBe(text);
    expect(out.count).toBe(0);
  });

  it("keeps lookalikes", () => {
    const integrity =
      "sha512-" + "Ab1/Cd2+Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1/Wx2Yz3Ab4Cd5Ef6Gh7Ij8Kl9Mn0Op==";
    const lines = [
      "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3",
      "123e4567-e89b-12d3-a456-426614174000",
      "dpl_7Hq2abcDEF123456789xyzABC",
      "/vercel/path0/node_modules/next/dist/server.js",
      "static/chunks/main-3f2a9b1c7d8e.js",
      "npm WARN deprecated foo@1.2.3",
      `integrity ${integrity}`,
      `integrity ${integrity.replace("sha512-", "sha384-")}`,
      "DEPLOYMENT_ID=dpl_7Hq2abcDEF123456789xyzABC",
      "VERCEL_GIT_COMMIT_SHA=a94a8fe5ccb19ba61c4c0873d391e987982fbbd3",
      "SOME_LONG_FLAG_NAME_HERE=abc123",
      "Basic authentication is required",
    ];
    const text = lines.join("\n");
    const out = redactSecrets(text);
    expect(out.text).toBe(text);
    expect(out.count).toBe(0);
  });

  // Standard base64 keeps "/" in the value; fake values, built in pieces so none is a real key.
  const slashSecrets = [
    "aB3dE5/" + "gH7jK9mN1pQ3rS5tU7vW9xY1zA3bC5dE7fG9h",
    "Zk8/" + "Pq2rT9vW/" + "x4Yb7Nc1Lm5/" + "Hd3Gf6Js0Ka9Q",
    "wJalrXUtnFEMI/" + "K7MDENG/" + "bPxRfiCYEXAMPLEKEY",
    "Qm9/" + "vRt7Ux2Yz/" + "5Bc8De1Fg4/" + "Hi7Jk0Lm3No6",
    // A "/" at the start or end, or a "//", is ordinary base64 and not a path signal.
    "/iWJDLdr1oQS4" + "MUFoudk9Pse",
    "HsuFtdxU0s6Iut" + "uBMJRDn0e/",
    "ACfm6ua5OjHkSyGCp/" + "9zoo0Uyo0ADBg/",
    "jOzzX8RnzTTjwQwbsIFMcj//" + "8VxKq3Xt",
    "dKMtJ7v//muYpxRjanCU9/" + "QqDMAwdmMgq07mAHXe",
  ];

  it.each(slashSecrets)("redacts a base64 secret that contains /: %s", (secret) => {
    const cases: Array<[string, string]> = [
      [`value=${secret}`, "value=[REDACTED:high_entropy]"],
      [`using key ${secret} in build`, "using key [REDACTED:high_entropy] in build"],
      [`key ${secret}. Done`, "key [REDACTED:high_entropy]. Done"],
      [`{"value":"${secret}"}`, '{"value":"[REDACTED:high_entropy]"}'],
      [`{\\"value\\":\\"${secret}\\"}`, '{\\"value\\":\\"[REDACTED:high_entropy]\\"}'],
    ];
    for (const [input, expected] of cases) {
      const out = redactSecrets(input);
      expect(out.text).toBe(expected);
      expect(out.count).toBe(1);
      expect(redactSecrets(out.text)).toEqual({ text: out.text, count: 0 });
    }
  });

  it("keeps paths, URLs, chunk names and ids that contain /", () => {
    const integrity = "sha512-" + "Zk8/Pq2rT9vW/x4Yb7Nc1Lm5/" + "Hd3Gf6Js0Ka9Q+Ab1/Cd2Ef3Gh4==";
    const lines = [
      "/vercel/path0/node_modules/.pnpm/next@15.0.3_react-dom@19.0.0_react@19.0.0/node_modules/next/dist/server.js",
      "/vercel/output/static/_next/static/chunks/app/page-8f2e1a3b4c5d6e7f.js",
      "/vercel/path0/.next/server/app/page.js",
      "/_next/static/css/Ab3xYz9KqLm2Np4R.css",
      "/api/v1/Users/42",
      "/opt/buildhome/.cache/pnpm",
      "src/app/page.tsx",
      "src/components/Button/index.tsx",
      ".next/static/chunks/abc123def456ghi789jkl012.js",
      "static/chunks/pages/_app-1a2b3c4d5e6f7a8b.js",
      "static/chunks/app/layout-8f2e1a3b4c5d6e7f.js",
      "static/chunks/webpack-8f2e1a3b4c5d6e7f9a0b.js",
      "/_next/static/Ab3xYz9KqLm2Np4Rs6Tu8/_buildManifest.js",
      "_next/static/Ab3xYz9KqLm2Np4Rs6Tu8/_ssgManifest.js",
      "https://example.com/api/v1/users/42",
      "GET https://web-abc123def456.vercel.app/api/Hx7Kp2Qz9Lm4Vb8Nc3/items 200",
      "example.com/foo",
      `"integrity": "${integrity}"`,
      `integrity=${integrity}`,
      "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3/a94a8fe5ccb19ba61c4c0873d391e987982fbbd3",
      "123e4567-e89b-12d3-a456-426614174000/123e4567-e89b-12d3-a456-426614174000",
      "dpl_7Hq2abcDEF123456789xyzABC/prj_7Hq2abcDEF123456789xyzABC",
      "team_7Hq2abcDEF123456789xyzABC/dpl_7Hq2abcDEF123456789xyzABC",
      "refs/heads/feature/Abc123-fix",
    ];
    for (const line of lines) {
      const out = redactSecrets(line);
      expect(out.text).toBe(line);
      expect(out.count).toBe(0);
    }
  });

  it("still judges a mixed-case file name and a random run inside a path", () => {
    const random = "Zk3Qp9Xv2Lm8Ty5Bn7Wc4Rh6Jd1Fs0Ga";
    const out = redactSecrets(`static/chunks/${random}.js and /api/hook/${random}/x`);
    expect(out.text).toBe(
      "static/chunks/[REDACTED:high_entropy].js and /api/hook/[REDACTED:high_entropy]/x",
    );
    expect(out.count).toBe(2);
  });

  it("ends a secret-named value at a truncation marker at the end of a line", () => {
    const marker = "[truncated: 49500 more characters]";
    const cases: Array<[string, string]> = [
      [`API_TOKEN=abcdefghij0123${marker}`, `API_TOKEN=[REDACTED:secret_value]${marker}`],
      [`{"token": "abcdefghij0123${marker}`, `{"token": "[REDACTED:secret_value]${marker}`],
      [
        `{\\"token\\":\\"abcdefghij0123${marker}`,
        `{\\"token\\":\\"[REDACTED:secret_value]${marker}`,
      ],
      [`password: 'abc''def${marker}\nnext`, `password: '[REDACTED:secret_value]${marker}\nnext`],
    ];
    for (const [input, expected] of cases) {
      const out = redactSecrets(input);
      expect(out.text).toBe(expected);
      expect(out.count).toBe(1);
      expect(redactSecrets(out.text)).toEqual({ text: out.text, count: 0 });
    }
  });

  it("does not let a marker in the middle of a line end a value early", () => {
    // Unquoted: the value runs to whitespace as before (the marker's own space).
    const out = redactSecrets("API_TOKEN=abc[truncated: 5 more characters]def tail");
    expect(out.text).toBe("API_TOKEN=[REDACTED:secret_value] 5 more characters]def tail");
    const quoted = redactSecrets('"token": "abc[truncated: 5 more characters]def" tail');
    expect(quoted.text).toBe('"token": "[REDACTED:secret_value]" tail');
  });

  it("is idempotent", () => {
    const text = [
      ...known.map(([, secret]) => secret),
      "Authorization: Bearer Tk4m9Xq2Lp7Vb3Nc8",
      "https://deploy:hunter2pw@example.com/x",
      "DATABASE_URL=postgres://a:b@h/d",
      "STRIPE_SECRET_KEY=abc",
      '"apiKey": "x1y2"',
      "NEXT_PUBLIC_ID=Zk3Qp9Xv2Lm8Ty5Bn7Wc4Rh6Jd1Fs0GaE2uVoI9x",
    ].join("\n");
    const once = redactSecrets(text);
    expect(once.count).toBeGreaterThan(0);
    const twice = redactSecrets(once.text);
    expect(twice.count).toBe(0);
    expect(twice.text).toBe(once.text);
  });

  it("catches formats that used to slip through", () => {
    const cases: Array<[string, string, string]> = [
      [
        '{\\"password\\":\\"hunter2xyz\\"}',
        "hunter2xyz",
        '{\\"password\\":\\"[REDACTED:secret_value]\\"}',
      ],
      [
        "REDIS_URL=redis://:s3cretpw@host:6379",
        "s3cretpw",
        "REDIS_URL=redis://:[REDACTED:url_password]@host:6379",
      ],
      ["x-api-key: abcdef123", "abcdef123", "x-api-key: [REDACTED:secret_value]"],
      [
        "Authorization: bearer Tk4m9Xq2Lp7Vb3Nc8",
        "Tk4m9Xq2Lp7Vb3Nc8",
        "Authorization: bearer [REDACTED:bearer]",
      ],
      [
        "Authorization: Basic dXNlcjpwYXNzd29yZA==",
        "dXNlcjpwYXNzd29yZA",
        "Authorization: Basic [REDACTED:basic_auth]",
      ],
      ['PASSWORD="my secret pass" next', "secret pass", 'PASSWORD="[REDACTED:secret_value]" next'],
      ["postgres://u:p@ss@h/d", "ss@", "postgres://u:[REDACTED:url_password]@h/d"],
    ];
    for (const [input, leaked, expected] of cases) {
      const out = redactSecrets(input);
      expect(out.text).toBe(expected);
      expect(out.text).not.toContain(leaked);
      expect(out.count).toBe(1);
      expect(redactSecrets(out.text).count).toBe(0);
    }
  });

  const MB2 = 2 * 1024 * 1024;
  const rep = (unit: string) => unit.repeat(Math.ceil(MB2 / unit.length));
  const realisticUnit =
    "npm WARN deprecated foo@1.2.3 /vercel/path0/node_modules/next/dist/server.js static/chunks/main-3f2a9b1c7d8e.js key=value ";
  // One line per TOKEN=<k backslashes>"x with k counting down: many distinct escaped openings.
  const countdown = () => {
    const lines: string[] = [];
    let size = 0;
    for (let k = 2100; size < MB2 && k > 0; k--) {
      const line = `TOKEN=${"\\".repeat(k)}"x`;
      lines.push(line);
      size += line.length + 1;
    }
    while (size < MB2) {
      lines.push('TOKEN=\\"x');
      size += 10;
    }
    return lines.join("\n");
  };
  const adversarial: Array<[string, string]> = [
    ["realistic text", rep(realisticUnit)],
    ["unbroken run", "a".repeat(MB2)],
    ["escaped openings, countdown", countdown()],
    ["escaped openings, same line", rep('TOKEN=\\"x')],
    ["yaml doubled quotes", rep("password: 'a''")],
    ["backslash runs", rep('PASSWORD="' + "\\".repeat(51))],
    ["jwt restarts", rep("-eyJ")],
    ["jwt dotted", rep("eyJa.eyJb ")],
    ["pem BEGIN only", rep("-----BEGIN PRIVATE KEY-----")],
    ["pem BEGIN plus body", rep("-----BEGIN PRIVATE KEY-----" + "A".repeat(1000))],
    ["pem BEGIN caps", rep("-----BEGIN A")],
    ["pem BEGIN dashes", rep("-----BEGIN PRIVATE KEY-----" + "-".repeat(100))],
    ["pem BEGIN single dashes", rep("-----BEGIN PRIVATE KEY-----" + "a-".repeat(100))],
    ["github prefix", rep("ghp_a")],
    ["github_pat prefix", rep("github_pat_")],
    ["sentry prefix", rep("sntrys_")],
    ["aws prefix", rep("AKIA")],
    ["stripe prefix", rep("sk_live_")],
    ["slack prefix", rep("xoxb-")],
    ["api key prefix", rep("sk-ant-")],
    ["bearer words", rep("Bearer ")],
    ["bearer spaces", "Bearer" + " ".repeat(MB2)],
    ["basic words", rep("Basic ")],
    ["url scheme starts", rep("a://u:")],
    ["url no @", "a://u:" + "b".repeat(MB2)],
    ["url many colons", "a://" + ":".repeat(MB2)],
    ["assignment quotes", rep('TOKEN="')],
    ["assignment unclosed", 'TOKEN="' + "x ".repeat(MB2 / 2)],
    ["assignment names", rep("a=")],
    ["assignment long name", "a".repeat(MB2) + "="],
    ["assignment escaped", rep('\\"a\\":\\"')],
    ["spaced words", rep("word ")],
    ["spaced secret flags", rep("--token ")],
    ["entropy random run", rep("Zk3Qp9Xv2Lm8Ty5Bn7Wc4Rh6Jd1Fs0Ga")],
    ["entropy integrity", rep("sha512-")],
    ["entropy name=value", rep("NAME=")],
    ["slash base64 units", rep("Ab1/")],
    ["slash lowercase units", rep("a/")],
    ["slash only", "/".repeat(MB2)],
    ["slash random span", rep("Zk8/Pq2rT9vW/x4Yb7Nc1Lm5/Hd3Gf6Js0Ka9Q")],
    ["slash name=value", rep("NAME=Ab1/")],
    ["slash path segments", rep("src/Ab3/x9/")],
    ["marker lines", rep("API_TOKEN=abc[truncated: 1 more characters]\n")],
    ["marker heads", rep("TOKEN=[truncated: ")],
  ];
  const best = (input: string) => {
    let min = Infinity;
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      redactSecrets(input);
      min = Math.min(min, performance.now() - start);
    }
    return min;
  };
  it.each(adversarial)("stays linear on adversarial input: %s", (_name, input) => {
    expect(input.length).toBeGreaterThanOrEqual(MB2 - 64);
    // Linear scaling (double the input, at most ~3x the time) plus a loose absolute bound,
    // so a slow CI machine does not flake but a quadratic regex still fails.
    const half = input.slice(0, input.length / 2);
    const tHalf = best(half);
    const tFull = best(input);
    expect(tFull).toBeLessThanOrEqual(3 * tHalf + 60);
    expect(tFull).toBeLessThan(1000);
  });

  it("stays fast at the production caps (5000 lines x 1000 chars)", () => {
    const line = (k: number) => `TOKEN=${"\\".repeat(1 + (k % 400))}"` + "x".repeat(500);
    const text = Array.from({ length: 5000 }, (_, k) => line(k)).join("\n");
    const start = performance.now();
    redactSecrets(text);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("never throws, even on a 16 MB unbroken run", () => {
    for (const unit of ["a", "Ab1", "-eyJ", "Zk3Qp9Xv2Lm8Ty5Bn7Wc4Rh6Jd1Fs0Ga"]) {
      const input = unit.repeat(Math.ceil((16 * 1024 * 1024) / unit.length));
      const out = redactSecrets(input);
      expect(out.text).not.toBe("[REDACTED:unprocessable]");
      // Random-looking runs are redacted; low-entropy or digit-free runs are kept.
      expect(out.count).toBe(unit.startsWith("Zk3") ? 1 : 0);
    }
    const plain = redactSecrets("a".repeat(16 * 1024 * 1024));
    expect(plain.count).toBe(0);
  });

  it("redacts a legacy encrypted PEM block, header lines included", () => {
    const pem = [
      "-----BEGIN RSA PRIVATE KEY-----",
      "Proc-Type: 4,ENCRYPTED",
      "DEK-Info: AES-128-CBC,A1B2C3D4E5F60718293A4B5C6D7E8F90",
      "",
      "kJ3x9Qw2Lm8Ty5Bn7Wc4Rh6Jd1Fs0GaEu",
      "Zy8xAb9Cd1Ef2Gh3",
      "-----END RSA PRIVATE KEY-----",
    ].join("\n");
    const out = redactSecrets(`before\n${pem}\nafter`);
    expect(out.text).toBe("before\n[REDACTED:private_key]\nafter");
    expect(out.count).toBe(1);
  });

  it("honours escapes and quotes inside assignment values", () => {
    const cases: Array<[string, string]> = [
      [
        '{\\"password\\":\\"ab\\\\\\"cdEFsecret\\"}',
        '{\\"password\\":\\"[REDACTED:secret_value]\\"}',
      ],
      [
        '{\\\\\\"password\\\\\\":\\\\\\"ab\\\\\\\\\\\\\\"cdEFsecret\\\\\\"}',
        '{\\\\\\"password\\\\\\":\\\\\\"[REDACTED:secret_value]\\\\\\"}',
      ],
      ["password: 'ab''cdEFsecret' next", "password: '[REDACTED:secret_value]' next"],
      ['{"password":"ab\\"cdEFsecret"}', '{"password":"[REDACTED:secret_value]"}'],
      [
        '\\\\\\"password\\\\\\":\\\\\\"value\\\\\\"',
        '\\\\\\"password\\\\\\":\\\\\\"[REDACTED:secret_value]\\\\\\"',
      ],
      ['PASSWORD=ab"cdEFsecret', "PASSWORD=[REDACTED:secret_value]"],
    ];
    for (const [input, expected] of cases) {
      const out = redactSecrets(input);
      expect(out.text).toBe(expected);
      expect(out.count).toBe(1);
      expect(redactSecrets(out.text).count).toBe(0);
    }
  });
});
