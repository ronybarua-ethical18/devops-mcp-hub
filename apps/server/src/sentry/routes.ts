// The dev-only route that connects Sentry for the caller's org: POST /sentry/connect takes a token, region, organization
// and project slugs, checks them with Sentry, saves them sealed, and announces the change. The token never appears in a reply, log or error.

import { SentryReadError } from "@hub/core";
import type { SentryRegion } from "@hub/integrations";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod/v4";
import { connectLogSerializers, jsonBodyOnly, sendText, toWebRequest } from "../dev-connect.js";
import type { McpAuthenticator } from "../mcp/auth.js";

/** Connects Sentry for the org it was built for (core's connectSentry with that org's repos). */
export type ConnectSentry = (input: {
  token: string;
  region: SentryRegion;
  org: string;
  projects: string[];
  actor: { actorId: string; traceId: string };
}) => Promise<{ projects: number; added: number; removed: number }>;

export interface SentryConnectDeps {
  connectFor: (orgId: string) => ConnectSentry;
  /** Its own authenticator (the dev one), never /mcp's: this stays dev-only until the #7 dashboard replaces it. */
  authenticator: McpAuthenticator;
}

export interface SentryRoutesOptions extends SentryConnectDeps {
  providersChanged: (orgId: string) => void;
}

const TEXT = {
  signIn: "Sign in to the hub first.",
  badBody:
    "The request body is not valid. Send JSON with token, region (us or de), organization and projects.",
  unknownProject: "A listed project was not found, or the token cannot see it. Nothing was saved.",
  refused: "Sentry rejected the token. Nothing was saved.",
  upstream: "Sentry could not be reached. Try again.",
  internal: "The hub hit an internal error. Try again later.",
};

// Only Sentry's US and EU regions: a self-hosted URL waits for the private-IP guard (#10).
const bodySchema = z.strictObject({
  token: z.string().min(1).max(200),
  region: z.enum(["us", "de"]),
  organization: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,49}$/),
  projects: z.array(z.string()).min(1).max(50),
});

/** Fixed status and text per error kind. Kinds the connect flow does not throw fall to 500. */
function replyFor(kind: SentryReadError["kind"]): { status: number; text: string } | null {
  switch (kind) {
    case "invalid_input":
      return { status: 400, text: TEXT.badBody };
    case "not_found":
    case "project_not_allowed":
      return { status: 400, text: TEXT.unknownProject };
    case "unauthorized":
    case "forbidden":
      return { status: 401, text: TEXT.refused };
    case "timeout":
    case "upstream":
    case "rate_limited":
      return { status: 502, text: TEXT.upstream };
    default:
      return null;
  }
}

export function sentryConnectRoutes(options: SentryRoutesOptions): FastifyPluginAsync {
  return async (scope) => {
    jsonBodyOnly(scope, TEXT, "sentry connect");

    scope.post(
      "/sentry/connect",
      { logSerializers: connectLogSerializers },
      async (request, reply) => {
        const caller = await options.authenticator.authenticate(toWebRequest(request));
        if (caller === null) return sendText(reply, 401, TEXT.signIn);
        const parsed = bodySchema.safeParse(request.body);
        // Zod's issues can quote the input: never logged or sent.
        if (!parsed.success) return sendText(reply, 400, TEXT.badBody);
        const { token, region, organization, projects } = parsed.data;

        let result: Awaited<ReturnType<ConnectSentry>>;
        try {
          result = await options.connectFor(caller.orgId)({
            token,
            region,
            org: organization,
            projects,
            actor: { actorId: caller.userId, traceId: request.id },
          });
        } catch (error) {
          if (error instanceof SentryReadError) {
            const mapped = replyFor(error.kind);
            request.log.warn({ kind: error.kind }, "sentry connect refused");
            if (mapped !== null) return sendText(reply, mapped.status, mapped.text);
            return sendText(reply, 500, TEXT.internal);
          }
          // Only the error's class name: a lower layer's message could carry the token or the body.
          const name = error instanceof Error ? error.name : typeof error;
          request.log.error({ errorName: name }, "sentry connect failed");
          return sendText(reply, 500, TEXT.internal);
        }

        request.log.info({ projects: result.projects }, "sentry connected");
        // The connection is saved: a failed notice must not turn that into an error for the caller.
        try {
          options.providersChanged(caller.orgId);
        } catch (error) {
          const name = error instanceof Error ? error.name : typeof error;
          request.log.error({ errorName: name }, "sentry connect notice failed");
        }
        const { projects: count, added, removed } = result;
        return reply
          .code(200)
          .header("cache-control", "no-store")
          .send({ projects: count, added, removed });
      },
    );
  };
}
