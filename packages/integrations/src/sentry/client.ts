// The Sentry read client: get a project, list issues, get an issue and its latest event.
// Checks every id and filter before building a URL or search query; returns plain typed objects only.

import { SentryError } from "./errors.js";
import {
  CURSOR,
  DEFAULT_BASE_URLS,
  DEFAULT_TIMEOUT_MS,
  discardBody,
  errorForStatus,
  nextCursor,
  readJson,
  send,
  type SentryRegion,
} from "./http.js";
import {
  eventSchema,
  exceptionDataSchema,
  issueListSchema,
  issueSchema,
  projectSchema,
  type RawEvent,
  type RawIssue,
} from "./schemas.js";

export type { SentryRegion };

export interface SentryAuth {
  token: string;
  region: SentryRegion;
  org: string;
}

export interface SentryProject {
  id: string;
  slug: string;
  name: string;
}

/** Text fields (`title`, `culprit`, `shortId`, `firstRelease`) come from other people: untrusted. */
export interface SentryIssue {
  id: string;
  shortId: string;
  title: string;
  culprit: string | null;
  level: string;
  status: string;
  projectId: string;
  firstSeen: string;
  lastSeen: string;
  count: number;
  userCount: number;
  firstRelease: string | null;
}

export interface SentryFrame {
  filename: string | null;
  function: string | null;
  module: string | null;
  lineNo: number | null;
  colNo: number | null;
  inApp: boolean;
  context: Array<[number, string]>;
}

export interface SentryException {
  type: string | null;
  value: string | null;
  frames: SentryFrame[];
}

/** Only the allowlisted fields of an event; every string is untrusted and not yet scrubbed. */
export interface SentryEvent {
  id: string;
  dateCreated: string;
  platform: string | null;
  release: string | null;
  environment: string | null;
  message: string | null;
  tags: Array<{ key: string; value: string }>;
  exceptions: SentryException[];
}

export interface SentryCallOptions {
  signal?: AbortSignal;
}

export interface ListIssuesQuery {
  /** Numeric Sentry project id. */
  projectId: string;
  environment?: string;
  /** Issues first seen in this release. */
  firstRelease?: string;
  /** Issues first seen within the last N hours (1 to 2160). */
  firstSeenWithinHours?: number;
  limit: number;
  cursor?: string;
}

export interface SentryClient {
  getProject(auth: SentryAuth, slug: string, o?: SentryCallOptions): Promise<SentryProject>;
  listIssues(
    auth: SentryAuth,
    q: ListIssuesQuery,
    o?: SentryCallOptions,
  ): Promise<{ items: SentryIssue[]; nextCursor: string | null }>;
  getIssue(auth: SentryAuth, id: string, o?: SentryCallOptions): Promise<SentryIssue>;
  /** null when Sentry has no stored event for the issue (a 404 from this endpoint). */
  getLatestEvent(
    auth: SentryAuth,
    issueId: string,
    o?: SentryCallOptions,
  ): Promise<SentryEvent | null>;
}

export const SLUG = /^[a-z0-9][a-z0-9_-]{0,49}$/;
export const NUMERIC_ID = /^[1-9][0-9]{0,19}$/;
/** No whitespace, quote, backslash or slash, so a release can't break out of the search query. */
export const RELEASE = /^(?!\.{1,2}$)[^\s"\\/]{1,200}$/;
export const ENVIRONMENT = /^[^\s"\\/]{1,64}$/;
export const MAX_ISSUE_LIMIT = 100;
export const MAX_FIRST_SEEN_HOURS = 2160;
/** Sent with every issue list so the window doesn't depend on an undocumented server default. */
export const STATS_PERIOD = "90d";

function check(ok: boolean): void {
  if (!ok) throw new SentryError("invalid_input");
}

function checkAuth(auth: SentryAuth): void {
  check(SLUG.test(auth.org) && (auth.region === "us" || auth.region === "de"));
}

function checkQuery(q: ListIssuesQuery): void {
  check(NUMERIC_ID.test(q.projectId));
  check(Number.isInteger(q.limit) && q.limit >= 1 && q.limit <= MAX_ISSUE_LIMIT);
  if (q.environment !== undefined) check(ENVIRONMENT.test(q.environment));
  if (q.firstRelease !== undefined) check(RELEASE.test(q.firstRelease));
  if (q.firstSeenWithinHours !== undefined) {
    const h = q.firstSeenWithinHours;
    check(Number.isInteger(h) && h >= 1 && h <= MAX_FIRST_SEEN_HOURS);
  }
  if (q.cursor !== undefined) check(CURSOR.test(q.cursor));
}

/** Built only from checked values (ADR 0009, "Search syntax"). */
function searchQuery(q: ListIssuesQuery): string {
  const parts: string[] = [];
  if (q.firstRelease !== undefined) parts.push(`firstRelease:"${q.firstRelease}"`);
  if (q.firstSeenWithinHours !== undefined) parts.push(`firstSeen:-${q.firstSeenWithinHours}h`);
  return parts.join(" ");
}

function toIssue(raw: RawIssue): SentryIssue {
  return {
    id: raw.id,
    shortId: raw.shortId,
    title: raw.title,
    culprit: raw.culprit ?? null,
    level: raw.level,
    status: raw.status,
    projectId: raw.project.id,
    firstSeen: raw.firstSeen,
    lastSeen: raw.lastSeen,
    count: Number(raw.count),
    userCount: raw.userCount,
    firstRelease: raw.firstRelease?.version ?? null,
  };
}

function toEvent(raw: RawEvent): SentryEvent {
  const exceptions: SentryException[] = [];
  for (const entry of raw.entries) {
    if (entry.type !== "exception") continue;
    const data = exceptionDataSchema.safeParse(entry.data);
    if (!data.success) throw new SentryError("upstream", { detail: "unexpected reply shape" });
    for (const value of data.data.values ?? []) {
      exceptions.push({
        type: value.type ?? null,
        value: value.value ?? null,
        frames: (value.stacktrace?.frames ?? []).map((f) => ({
          filename: f.filename ?? null,
          function: f.function ?? null,
          module: f.module ?? null,
          lineNo: f.lineNo ?? null,
          colNo: f.colNo ?? null,
          inApp: f.inApp === true,
          context: (f.context ?? []).map(([n, text]): [number, string] => [n, text ?? ""]),
        })),
      });
    }
  }
  const tags = raw.tags ?? [];
  return {
    id: raw.id,
    dateCreated: raw.dateCreated,
    platform: raw.platform ?? null,
    release: raw.release?.version ?? null,
    environment: tags.find((t) => t.key === "environment")?.value ?? null,
    message: raw.message ?? null,
    tags: tags.map((t) => ({ key: t.key, value: t.value })),
    exceptions,
  };
}

export function createSentryClient(
  options: { baseUrls?: Partial<Record<SentryRegion, string>>; timeoutMs?: number } = {},
): SentryClient {
  const bases = { ...DEFAULT_BASE_URLS, ...options.baseUrls };
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function get(
    auth: SentryAuth,
    path: string,
    params: URLSearchParams | undefined,
    o: SentryCallOptions | undefined,
  ): Promise<Response> {
    const query = params === undefined ? "" : `?${params.toString()}`;
    const response = await send(
      `${bases[auth.region]}${path}${query}`,
      {
        method: "GET",
        headers: {
          authorization: `Bearer ${auth.token}`,
          accept: "application/json",
          "user-agent": "devops-mcp-hub",
        },
      },
      timeoutMs,
      o?.signal,
    );
    if (!response.ok) {
      const error = errorForStatus(response);
      discardBody(response);
      throw error;
    }
    return response;
  }

  return {
    async getProject(auth, slug, o) {
      checkAuth(auth);
      check(SLUG.test(slug));
      const response = await get(auth, `/api/0/projects/${auth.org}/${slug}/`, undefined, o);
      const raw = await readJson(response, projectSchema, o?.signal);
      return { id: raw.id, slug: raw.slug, name: raw.name };
    },

    async listIssues(auth, q, o) {
      checkAuth(auth);
      checkQuery(q);
      const params = new URLSearchParams({
        project: q.projectId,
        query: searchQuery(q),
        limit: String(q.limit),
        statsPeriod: STATS_PERIOD,
      });
      if (q.environment !== undefined) params.set("environment", q.environment);
      if (q.cursor !== undefined) params.set("cursor", q.cursor);
      const response = await get(auth, `/api/0/organizations/${auth.org}/issues/`, params, o);
      // The body is read first, so a cursor error below never leaves it unread.
      const rows = await readJson(response, issueListSchema, o?.signal);
      return { items: rows.map(toIssue), nextCursor: nextCursor(response.headers.get("link")) };
    },

    async getIssue(auth, id, o) {
      checkAuth(auth);
      check(NUMERIC_ID.test(id));
      const path = `/api/0/organizations/${auth.org}/issues/${id}/`;
      return toIssue(await readJson(await get(auth, path, undefined, o), issueSchema, o?.signal));
    },

    async getLatestEvent(auth, issueId, o) {
      checkAuth(auth);
      check(NUMERIC_ID.test(issueId));
      const path = `/api/0/organizations/${auth.org}/issues/${issueId}/events/latest/`;
      let response: Response;
      try {
        response = await get(auth, path, undefined, o);
      } catch (error) {
        if (error instanceof SentryError && error.kind === "not_found") return null;
        throw error;
      }
      return toEvent(await readJson(response, eventSchema, o?.signal));
    },
  };
}
