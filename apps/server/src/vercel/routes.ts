// The dev-only route that connects Vercel for the caller's org: POST /vercel/connect takes a team token and project list,
// checks them with Vercel, saves them sealed, and announces the change. The token never appears in a reply, log or error.

import { VercelReadError } from "@hub/core";
import type { FastifyError, FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod/v4";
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

/** A token, a list and an id: 16 KiB is plenty, and a bigger body is refused before it is parsed. */
const BODY_LIMIT = 16 * 1024;

const bodySchema = z.strictObject({
  token: z.string().min(1).max(200),
  teamId: z
    .string()
    .regex(/^team_[A-Za-z0-9]{1,64}$/)
    .optional(),
  projects: z.array(z.string()).min(1).max(50),
});

/** The body holds the token: request logs show the method and path only. */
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
    // Only JSON, parsed here: Fastify's own parser errors (and V8's JSON errors) quote the body, so they never surface.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser(
      "application/json",
      { parseAs: "string", bodyLimit: BODY_LIMIT },
      (_request, body, done) => {
        try {
          done(null, JSON.parse(String(body)) as unknown);
        } catch {
          done(Object.assign(new Error("invalid json"), { statusCode: 400 }), undefined);
        }
      },
    );
    // Every failure before the handler (no parser for the type, too big, bad JSON) gets fixed text; only the code is logged.
    scope.setErrorHandler((error: FastifyError, request, reply) => {
      const status = error.statusCode ?? 500;
      if (status >= 400 && status < 500) {
        request.log.info({ code: error.code ?? "invalid_body" }, "vercel connect body refused");
        return send(reply, 400, TEXT.badBody);
      }
      request.log.error({ code: error.code ?? "unknown" }, "vercel connect failed");
      return send(reply, 500, TEXT.internal);
    });

    scope.post("/vercel/connect", { logSerializers }, async (request, reply) => {
      const caller = await options.authenticator.authenticate(toWebRequest(request));
      if (caller === null) return send(reply, 401, TEXT.signIn);
      const parsed = bodySchema.safeParse(request.body);
      // Zod's issues can quote the input: never logged or sent.
      if (!parsed.success) return send(reply, 400, TEXT.badBody);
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
          if (mapped !== null) return send(reply, mapped.status, mapped.text);
          return send(reply, 500, TEXT.internal);
        }
        // Only the error's class name: a lower layer's message could carry the token or the body.
        const name = error instanceof Error ? error.name : typeof error;
        request.log.error({ errorName: name }, "vercel connect failed");
        return send(reply, 500, TEXT.internal);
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
    });
  };
}
