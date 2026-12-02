// The two browser routes of the GitHub App install: /github/install sends a signed-in caller to GitHub with a state,
// and /github/setup (GitHub's redirect back) checks that state, links the installation for its org and says how it went.

import { InstallLinkError, type LinkResult } from "@hub/core";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import type { McpAuthenticator } from "../mcp/auth.js";
import type { InstallStates } from "./state.js";

export type SetupAction = "install" | "update" | "request";

/** Links one installation for the org it was built for (core's linkGithubInstallation with that org's repos). */
export type LinkInstallation = (input: {
  installationId: string;
  setupAction: SetupAction;
  traceId: string;
}) => Promise<LinkResult>;

export interface GithubInstallDeps {
  appSlug: string;
  states: InstallStates;
  linkFor: (orgId: string) => LinkInstallation;
  /**
   * Who may start an install. Deliberately its own, never /mcp's authenticator: the callback can't prove the installer
   * owns the installation (threat-model row 5), so these routes stay dev-only until #4 decides how they authenticate.
   */
  authenticator: McpAuthenticator;
}

export interface GithubRoutesOptions extends GithubInstallDeps {
  providersChanged: (orgId: string) => void;
}

const TEXT = {
  signIn: "Sign in to the hub first.",
  invalid: "This install link is invalid or expired. Start again from the hub.",
  notUsable: "This GitHub installation can't be used. Install the hub's GitHub App again.",
  tooMany: "This installation has more than 500 repositories. Pick fewer on GitHub and try again.",
  upstream: "GitHub could not be reached. Try again.",
  internal: "The hub hit an internal error. Try again later.",
  pending:
    "The GitHub install is waiting for approval by an owner. Once it is approved, start again from the hub.",
  linked: (repos: number) => `GitHub connected: ${repos} repositories. You can close this tab.`,
};

const SETUP_ACTIONS: readonly string[] = ["install", "update", "request"] satisfies SetupAction[];
const isSetupAction = (value: unknown): value is SetupAction =>
  typeof value === "string" && SETUP_ACTIONS.includes(value);

type Query = Record<string, string | string[] | undefined>;

/** The query string holds the state and installation id: request logs show the path only. */
const logSerializers = {
  req: (req: FastifyRequest) => ({ method: req.method, url: req.url.split("?")[0] }),
};

function send(reply: FastifyReply, status: number, text: string): FastifyReply {
  return reply
    .code(status)
    .header("cache-control", "no-store")
    .type("text/plain; charset=utf-8")
    .send(text);
}

/** The authenticator takes a web Request; only the headers matter to it. */
function toWebRequest(request: FastifyRequest): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (typeof value === "string") headers.set(name, value);
    else if (Array.isArray(value)) for (const item of value) headers.append(name, item);
  }
  return new Request(new URL(request.url, "http://hub.invalid"), {
    method: request.method,
    headers,
  });
}

export function githubInstallRoutes(options: GithubRoutesOptions): FastifyPluginAsync {
  return async (scope) => {
    scope.get("/github/install", { logSerializers }, async (request, reply) => {
      const caller = await options.authenticator.authenticate(toWebRequest(request));
      if (caller === null) return send(reply, 401, TEXT.signIn);
      const state = encodeURIComponent(options.states.issue(caller.orgId));
      const slug = encodeURIComponent(options.appSlug);
      reply.header("cache-control", "no-store");
      return reply.redirect(
        `https://github.com/apps/${slug}/installations/new?state=${state}`,
        302,
      );
    });

    scope.get<{ Querystring: Query }>(
      "/github/setup",
      // No auto-HEAD route: a HEAD request (a link prefetch) would use up the single-use state.
      { logSerializers, exposeHeadRoute: false },
      async (request, reply) => {
        const { state, setup_action: action, installation_id: installationId } = request.query;
        // Use the state up first, so a replay is refused even if the rest of this request fails.
        const orgId = typeof state === "string" ? options.states.consume(state) : null;
        if (orgId === null) return send(reply, 400, TEXT.invalid);
        if (!isSetupAction(action)) return send(reply, 400, TEXT.invalid);
        // An install request waits for an owner's approval: GitHub sends no installation_id, and nothing is linked yet.
        if (action === "request") return send(reply, 200, TEXT.pending);
        if (typeof installationId !== "string" || !/^\d+$/.test(installationId)) {
          return send(reply, 400, TEXT.notUsable);
        }

        let result: LinkResult;
        try {
          result = await options.linkFor(orgId)({
            installationId,
            setupAction: action,
            traceId: request.id,
          });
        } catch (error) {
          if (error instanceof InstallLinkError) {
            // Only the kinds: tells a bad App id or key (github unauthorized) from an outage, with no body or token.
            request.log.warn(
              { kind: error.kind, githubKind: error.githubKind },
              "github install not linked",
            );
            if (error.kind === "upstream") return send(reply, 502, TEXT.upstream);
            return send(
              reply,
              400,
              error.kind === "too_many_repos" ? TEXT.tooMany : TEXT.notUsable,
            );
          }
          request.log.error({ err: error }, "github install failed");
          return send(reply, 500, TEXT.internal);
        }

        if (result.kind === "pending") return send(reply, 200, TEXT.pending);
        request.log.info({ repos: result.repos }, "github install linked");
        options.providersChanged(orgId);
        return send(reply, 200, TEXT.linked(result.repos));
      },
    );
  };
}
