// Reads and checks the server's environment variables (database URL, master key, GitHub App, port, MCP hosts).
// If anything is missing or wrong the server refuses to start, and it never prints the secret values.

import { parseMasterKey, type MasterKey } from "@hub/db";
import { z } from "zod/v4";

export interface Env {
  NODE_ENV: "development" | "test" | "production";
  PORT: number;
  LOG_LEVEL: "fatal" | "error" | "warn" | "info" | "debug" | "trace";
  DATABASE_URL: string;
  HUB_MASTER_KEY: MasterKey;
  /** GitHub App identity. Unset means GitHub is not configured and its tools stay hidden. */
  GITHUB_APP?: { appId: string; privateKey: string; slug: string };
  /** Fixed tenant for local development only. Never set in production (Phase 4 adds real auth). */
  DEV_AUTH?: { orgId: string; userId: string };
  /** Hostnames /mcp accepts in Host and Origin (DNS rebinding protection). */
  MCP_ALLOWED_HOSTS: string[];
}

/** Thrown when the environment is invalid. Carries variable names only, never values. */
export class EnvError extends Error {
  readonly variables: string[];

  constructor(variables: string[]) {
    super(
      `Invalid environment, fix these variables: ${variables.join(", ")} (values are never printed)`,
    );
    this.name = "EnvError";
    this.variables = variables;
  }
}

const port = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(65535));

const DEFAULT_MCP_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

// Host/Origin checks compare the request's lowercase hostname, without scheme or port, so entries must be the same shape:
// a DNS name or IPv4 address, or a bracketed IPv6 address. Anything else could never match and would 403 every request.
const HOSTNAME = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])$/;

// A comma-separated list of hostnames, each trimmed and lowercased; an empty list or a malformed name is refused.
const hostList = z
  .string()
  .transform((value) =>
    value
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name !== ""),
  )
  .refine((names) => names.length > 0 && names.every((name) => HOSTNAME.test(name)));

const pemPrivateKey = z
  .string()
  .transform((value) => value.replaceAll("\\n", "\n"))
  .refine((value) =>
    /^-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+-----END [A-Z ]*PRIVATE KEY-----\s*$/.test(value),
  );

const schema = z
  .object({
    // No schema default: dev auth must see whether NODE_ENV was really set. loadEnv applies it.
    NODE_ENV: z.enum(["development", "test", "production"]).optional(),
    PORT: port.optional(),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
    DATABASE_URL: z
      .string()
      .refine((value) => /^postgres(ql)?:\/\//.test(value) && URL.canParse(value)),
    HUB_MASTER_KEY: z.string().transform((value, ctx) => {
      try {
        return parseMasterKey(value);
      } catch {
        ctx.addIssue({ code: "custom", message: "invalid master key" });
        return z.NEVER;
      }
    }),
    GITHUB_APP_ID: z.string().regex(/^\d+$/).optional(),
    GITHUB_APP_PRIVATE_KEY: pemPrivateKey.optional(),
    // The App's URL name (github.com/apps/<slug>); the install route builds its redirect from it.
    GITHUB_APP_SLUG: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .optional(),
    DEV_AUTH_ORG_ID: z.uuid().optional(),
    DEV_AUTH_USER_ID: z.uuid().optional(),
    MCP_ALLOWED_HOSTS: hostList.optional(),
  })
  .superRefine((value, ctx) => {
    // Each group is all-or-nothing: name the missing variable, never a value.
    const groups = [
      ["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_SLUG"],
      ["DEV_AUTH_ORG_ID", "DEV_AUTH_USER_ID"],
    ] as const;
    for (const group of groups) {
      if (group.every((name) => value[name] === undefined)) continue;
      for (const name of group) {
        if (value[name] === undefined) {
          ctx.addIssue({ code: "custom", path: [name], message: "required together" });
        }
      }
    }
    // Dev auth fixes the tenant for every request, so it fails closed: it needs NODE_ENV set
    // explicitly to development or test. Production, or a forgotten NODE_ENV, refuses to start.
    const explicitDev = value.NODE_ENV === "development" || value.NODE_ENV === "test";
    if (
      !explicitDev &&
      (value.DEV_AUTH_ORG_ID !== undefined || value.DEV_AUTH_USER_ID !== undefined)
    ) {
      for (const name of ["DEV_AUTH_ORG_ID", "DEV_AUTH_USER_ID"]) {
        ctx.addIssue({
          code: "custom",
          path: [name],
          message: "needs NODE_ENV=development or test",
        });
      }
    }
  });

/** Validate the environment at boot. Fails fast with one error naming every bad variable. */
export function loadEnv(source: Record<string, string | undefined>): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    const names = new Set<string>();
    for (const issue of result.error.issues) names.add(String(issue.path[0] ?? "environment"));
    throw new EnvError([...names]);
  }
  const {
    NODE_ENV,
    PORT,
    GITHUB_APP_ID,
    GITHUB_APP_PRIVATE_KEY,
    GITHUB_APP_SLUG,
    DEV_AUTH_ORG_ID,
    DEV_AUTH_USER_ID,
    MCP_ALLOWED_HOSTS,
    ...rest
  } = result.data;
  const env: Env = {
    ...rest,
    NODE_ENV: NODE_ENV ?? "development",
    PORT: PORT ?? 4000,
    MCP_ALLOWED_HOSTS: MCP_ALLOWED_HOSTS ?? DEFAULT_MCP_HOSTS,
  };
  if (
    GITHUB_APP_ID !== undefined &&
    GITHUB_APP_PRIVATE_KEY !== undefined &&
    GITHUB_APP_SLUG !== undefined
  ) {
    env.GITHUB_APP = {
      appId: GITHUB_APP_ID,
      privateKey: GITHUB_APP_PRIVATE_KEY,
      slug: GITHUB_APP_SLUG,
    };
  }
  if (DEV_AUTH_ORG_ID !== undefined && DEV_AUTH_USER_ID !== undefined) {
    env.DEV_AUTH = { orgId: DEV_AUTH_ORG_ID, userId: DEV_AUTH_USER_ID };
  }
  return env;
}
