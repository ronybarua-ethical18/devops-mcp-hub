// Fake Sentry reply bodies built from the shapes in ADR 0009 ("Endpoints").
// Every id, token, person and address here is made up (documentation ranges only).

export const FAKE_TOKEN = "f".repeat(8) + "0123456789abcdef".repeat(3) + "a".repeat(8);
export const ORG = "acme";
export const PROJECT_SLUG = "web";
export const PROJECT_ID = "4505278496";
export const ISSUE_ID = "1234567";
export const SECRET_MARKER = "REPLY-BODY-MARKER-7c1";

export const projectBody = { id: PROJECT_ID, slug: PROJECT_SLUG, name: "Web", platform: "node" };

export function issueRow(n: number): Record<string, unknown> {
  return {
    id: String(1000 + n),
    shortId: `WEB-${n}`,
    title: `TypeError: thing ${n}`,
    culprit: "app/routes/index",
    level: "error",
    status: "unresolved",
    substatus: "new",
    project: { id: PROJECT_ID, slug: PROJECT_SLUG, name: "Web" },
    firstSeen: "2026-12-01T10:00:00Z",
    lastSeen: "2026-12-02T10:00:00Z",
    count: "150",
    userCount: 12,
    metadata: { value: SECRET_MARKER },
  };
}

export const issueBody = {
  ...issueRow(1),
  id: ISSUE_ID,
  firstRelease: { id: 1, version: "3f2a9b1c7d8e", shortVersion: "3f2a9b1" },
  lastRelease: null,
};

/** A latest event that carries every field the adapter must drop, each holding SECRET_MARKER. */
export const eventBody = {
  id: "9999aaaaca8b46d797c23c6077c6ff01",
  eventID: "9999aaaaca8b46d797c23c6077c6ff01",
  dateCreated: "2026-12-02T10:00:00Z",
  platform: "node",
  message: "",
  title: "TypeError: thing",
  release: { version: "3f2a9b1c7d8e", dateReleased: null, commitCount: 1 },
  tags: [
    { value: "production", key: "environment" },
    { value: "chrome", key: "browser" },
  ],
  user: { id: "u1", email: SECRET_MARKER, ip_address: SECRET_MARKER, username: SECRET_MARKER },
  contexts: { os: { name: SECRET_MARKER } },
  entries: [
    {
      type: "exception",
      data: {
        values: [
          {
            type: "TypeError",
            value: "Cannot read properties of undefined",
            module: null,
            mechanism: { type: "generic", handled: false },
            stacktrace: {
              frames: [
                {
                  filename: "node:internal/process",
                  function: "processTicks",
                  module: null,
                  lineNo: 1,
                  colNo: 2,
                  inApp: false,
                  context: [],
                  vars: { secret: SECRET_MARKER },
                  absPath: SECRET_MARKER,
                },
                {
                  filename: "app/routes/index.ts",
                  function: "loader",
                  module: "app.routes",
                  lineNo: 12,
                  colNo: 5,
                  inApp: true,
                  context: [
                    [11, "const user = await getUser();"],
                    [12, "return user.name;"],
                  ],
                  vars: { password: SECRET_MARKER },
                },
              ],
            },
            rawStacktrace: { frames: [{ filename: SECRET_MARKER }] },
          },
        ],
      },
    },
    {
      type: "request",
      data: {
        url: SECRET_MARKER,
        data: SECRET_MARKER,
        cookies: [["sid", SECRET_MARKER]],
        headers: [["Authorization", SECRET_MARKER]],
      },
    },
    { type: "breadcrumbs", data: { values: [{ message: SECRET_MARKER }] } },
  ],
};

export function link(nextCursor: string, results: boolean): string {
  return (
    `<http://x/?cursor=0:0:1>; rel="previous"; results="false"; cursor="0:0:1", ` +
    `<http://x/?cursor=${nextCursor}>; rel="next"; results="${results}"; cursor="${nextCursor}"`
  );
}
