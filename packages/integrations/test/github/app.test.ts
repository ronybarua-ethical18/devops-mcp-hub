// Tests for app.ts: reading a GitHub App installation with the App JWT (no installation token).
// GitHub is faked with msw; the fake checks the JWT signature, so a wrongly signed JWT fails here.

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { HttpResponse, delay, http } from "msw";
import { jwtVerify } from "jose";
import { createGithubApp } from "../../src/github/app.js";
import { GithubError } from "../../src/github/errors.js";
import { API, APP_ID, makeKeys, server } from "./msw.js";

const keys = makeKeys();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const installationBody = {
  id: 123,
  app_id: Number(APP_ID),
  account: { login: "acme", type: "Organization", id: 7, node_id: "ignored" },
  repository_selection: "selected",
  suspended_at: null,
  permissions: { contents: "read" },
};

function makeApp(options: { timeoutMs?: number } = {}): ReturnType<typeof createGithubApp> {
  return createGithubApp({ baseUrl: API, appId: APP_ID, privateKey: keys.pkcs1Pem, ...options });
}

async function failure(promise: Promise<unknown>): Promise<GithubError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof GithubError) return error;
    throw error;
  }
  throw new Error("expected a GithubError");
}

describe("createGithubApp.getInstallation", () => {
  it("maps the reply and sends GET /app/installations/:id with a valid App JWT", async () => {
    let seen: { url: string; method: string; jwt: string } | undefined;
    server.use(
      http.get(`${API}/app/installations/123`, ({ request }) => {
        seen = {
          url: new URL(request.url).pathname,
          method: request.method,
          jwt: request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "",
        };
        return HttpResponse.json(installationBody);
      }),
    );
    const info = await makeApp().getInstallation("123");
    expect(info).toEqual({
      id: "123",
      appId: APP_ID,
      account: { login: "acme", type: "Organization" },
      suspended: false,
      repositorySelection: "selected",
    });
    expect(seen?.method).toBe("GET");
    expect(seen?.url).toBe("/app/installations/123");
    const { payload } = await jwtVerify(seen?.jwt ?? "", keys.publicKey, {
      issuer: APP_ID,
      algorithms: ["RS256"],
    });
    expect(payload.iss).toBe(APP_ID);
  });

  it("reports a suspended installation", async () => {
    server.use(
      http.get(`${API}/app/installations/123`, () =>
        HttpResponse.json({ ...installationBody, suspended_at: "2026-11-01T00:00:00Z" }),
      ),
    );
    expect((await makeApp().getInstallation("123")).suspended).toBe(true);
  });

  it("maps 404 to not_found", async () => {
    server.use(
      http.get(`${API}/app/installations/123`, () =>
        HttpResponse.json({ message: "Not Found" }, { status: 404 }),
      ),
    );
    expect((await failure(makeApp().getInstallation("123"))).kind).toBe("not_found");
  });

  it("maps a slow reply to timeout", async () => {
    server.use(
      http.get(`${API}/app/installations/123`, async () => {
        await delay(500);
        return HttpResponse.json(installationBody);
      }),
    );
    expect((await failure(makeApp({ timeoutMs: 30 }).getInstallation("123"))).kind).toBe("timeout");
  });

  it("rejects a non-numeric id without making a request", async () => {
    let requests = 0;
    server.use(
      http.get(`${API}/app/installations/:id`, () => {
        requests += 1;
        return HttpResponse.json(installationBody);
      }),
    );
    for (const bad of ["abc", "12/../3", "", "1 2", "-5"]) {
      expect((await failure(makeApp().getInstallation(bad))).kind).toBe("invalid_input");
    }
    expect(requests).toBe(0);
  });

  it("never puts the private key or the JWT in an error", async () => {
    let jwt = "";
    server.use(
      http.get(`${API}/app/installations/123`, ({ request }) => {
        jwt = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
        return HttpResponse.json({ message: `bad ${jwt}` }, { status: 401 });
      }),
    );
    const rejected = await failure(makeApp().getInstallation("123"));
    const unusable = await failure(
      createGithubApp({ baseUrl: API, appId: APP_ID, privateKey: "not a pem" }).getInstallation(
        "123",
      ),
    );
    expect(rejected.kind).toBe("unauthorized");
    expect(unusable.kind).toBe("unauthorized");
    const body = keys.pkcs1Pem.split("\n")[1] ?? "";
    for (const error of [rejected, unusable]) {
      const text = `${error.message} ${error.stack ?? ""} ${JSON.stringify(error)}`;
      expect(text).not.toContain(jwt);
      expect(text).not.toContain(body);
      expect(text).not.toContain("PRIVATE KEY");
    }
  });
});
