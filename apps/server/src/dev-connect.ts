// Shared plumbing for the dev-only connect routes (POST /vercel/connect, POST /sentry/connect): JSON-only bodies with
// fixed-text errors, plain-text replies, and request logs that never include the body (it holds a provider token).

import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

/** A token, a list and an id or two: 16 KiB is plenty, and a bigger body is refused before it is parsed. */
const BODY_LIMIT = 16 * 1024;

/** The body holds the token: request logs show the method and path only. */
export const connectLogSerializers = {
  req: (req: FastifyRequest) => ({ method: req.method, url: req.url.split("?")[0] }),
};

export function sendText(reply: FastifyReply, status: number, text: string): FastifyReply {
  return reply
    .code(status)
    .header("cache-control", "no-store")
    .type("text/plain; charset=utf-8")
    .send(text);
}

/** The authenticator takes a web Request; only the headers matter to it. */
export function toWebRequest(request: FastifyRequest): Request {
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

/**
 * Only JSON, parsed here: Fastify's own parser errors (and V8's JSON errors) quote the body, so they never surface.
 * Every failure before the handler (no parser for the type, too big, bad JSON) gets fixed text; only the code is logged.
 */
export function jsonBodyOnly(
  scope: FastifyInstance,
  text: { badBody: string; internal: string },
  label: string,
): void {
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
  scope.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      request.log.info({ code: error.code ?? "invalid_body" }, `${label} body refused`);
      return sendText(reply, 400, text.badBody);
    }
    request.log.error({ code: error.code ?? "unknown" }, `${label} failed`);
    return sendText(reply, 500, text.internal);
  });
}
