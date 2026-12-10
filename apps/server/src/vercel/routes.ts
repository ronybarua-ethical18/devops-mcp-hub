// The dev-only route that connects Vercel for the caller's org: POST /vercel/connect takes a team token and project list,
// checks them with Vercel, saves them sealed, and announces the change. The token never appears in a reply, log or error.

import { VercelReadError } from "@hub/core";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod/v4";
import { connectLogSerializers, jsonBodyOnly, sendText, toWebRequest } from "../dev-connect.js";
import type { McpAuthenticator } from "../mcp/auth.js";

/** Connects Vercel for the org it was built for (core's connectVercel with that org's repos). */
export type ConnectVercel = (input: {
  token: string;
  teamId: string | null;
  projects: string[];
  actor: { actorId: string; traceId: string };
}) => Promise<{ projects: number; added: number; removed: number }>;

export interface VercelConnectDeps {
  connectFor: (orgId: string) => ConnectVercel;
  /** Its own authenticator (the dev one), never /mcp's: this stays dev-only until the #7 dashboard replaces it. */
  authenticator: McpAuthenticator;
}

export interface VercelRoutesOptions extends VercelConnectDeps {
  providersChanged: (orgId: string) => void;
}

const TEXT = {
  signIn: "Sign in to the hub first.",
  badBody: "The request body is not valid. Send JSON with token, projects and, for a team, teamId.",
  unknownProject: "A listed project was not found, or the token cannot see it. Nothing was saved.",
  refused: "Vercel rejected the token. Nothing was saved.",
  upstream: "Vercel could not be reached. Try again.",
  internal: "The hub hit an internal error. Try again later.",
};

const bodySchema = z.strictObject({
  token: z.string().min(1).max(200),
  teamId: z
    .string()
    .regex(/^team_[A-Za-z0-9]{1,64}$/)
    .optional(),
  projects: z.array(z.string()).min(1).max(50),
});

/** Fixed status and text per error kind. Kinds the connect flow does not throw fall to 500. */
function replyFor(kind: VercelReadError["kind"]): { status: number; text: string } | null {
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

export function vercelConnectRoutes(options: VercelRoutesOptions): FastifyPluginAsync {
  return async (scope) => {
    jsonBodyOnly(scope, TEXT, "vercel connect");

    scope.post(
      "/vercel/connect",
      { logSerializers: connectLogSerializers },
      async (request, reply) => {
        const caller = await options.authenticator.authenticate(toWebRequest(request));
        if (caller === null) return sendText(reply, 401, TEXT.signIn);
        const parsed = bodySchema.safeParse(request.body);
        // Zod's issues can quote the input: never logged or sent.
        if (!parsed.success) return sendText(reply, 400, TEXT.badBody);
        const { token, teamId, projects } = parsed.data;

        let result: Awaited<ReturnType<ConnectVercel>>;
        try {
          result = await options.connectFor(caller.orgId)({
            token,
            teamId: teamId ?? null,
            projects,
            actor: { actorId: caller.userId, traceId: request.id },
          });
        } catch (error) {
          if (error instanceof VercelReadError) {
            const mapped = replyFor(error.kind);
            request.log.warn({ kind: error.kind }, "vercel connect refused");
            if (mapped !== null) return sendText(reply, mapped.status, mapped.text);
            return sendText(reply, 500, TEXT.internal);
          }
          // Only the error's class name: a lower layer's message could carry the token or the body.
          const name = error instanceof Error ? error.name : typeof error;
          request.log.error({ errorName: name }, "vercel connect failed");
          return sendText(reply, 500, TEXT.internal);
        }

        request.log.info({ projects: result.projects }, "vercel connected");
        // The connection is saved: a failed notice must not turn that into an error for the caller.
        try {
          options.providersChanged(caller.orgId);
        } catch (error) {
          const name = error instanceof Error ? error.name : typeof error;
          request.log.error({ errorName: name }, "vercel connect notice failed");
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
