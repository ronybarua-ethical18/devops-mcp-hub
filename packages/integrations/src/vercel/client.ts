// The Vercel read client: get a project, list and get deployments, page through a build log.
// Checks every id before building a URL, and returns plain typed objects (no raw Vercel bodies).

import { VercelError } from "./errors.js";
import {
  DEFAULT_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  discardBody,
  errorForStatus,
  readJson,
  send,
} from "./http.js";
import {
  deploymentListSchema,
  deploymentSchema,
  eventListSchema,
  projectSchema,
  type RawDeployment,
  type RawEvent,
} from "./schemas.js";

export interface VercelAuth {
  token: string;
  teamId: string | null;
}

export interface VercelProject {
  id: string;
  name: string;
}

/** Text fields (`name`, `commitMessage`, `errorMessage`...) come from other people: untrusted. */
export interface VercelDeployment {
  id: string;
  projectId: string | null;
  name: string | null;
  state: string;
  target: string | null;
  createdAt: string | null;
  readyAt: string | null;
  url: string | null;
  commitSha: string | null;
  commitMessage: string | null;
  commitRef: string | null;
  creator: string | null;
  errorMessage: string | null;
}

/** Build-log lines, each cut to MAX_LOG_LINE_CHARS; lineLengths[i] is line i's length as Vercel sent it. */
export interface BuildLog {
  lines: string[];
  lineLengths: number[];
  truncated: boolean;
}

export interface VercelCallOptions {
  signal?: AbortSignal;
}

export interface VercelClient {
  getProject(auth: VercelAuth, idOrName: string, o?: VercelCallOptions): Promise<VercelProject>;
  listDeployments(
    auth: VercelAuth,
    q: {
      projectId: string;
      target?: "production" | "preview";
      state?: "BUILDING" | "ERROR" | "INITIALIZING" | "QUEUED" | "READY" | "CANCELED";
      limit: number;
      until?: number;
    },
    o?: VercelCallOptions,
  ): Promise<{ items: VercelDeployment[]; nextUntil: number | null }>;
  getDeployment(auth: VercelAuth, id: string, o?: VercelCallOptions): Promise<VercelDeployment>;
  /** Pages through build events oldest first; stops at maxLines, on `signal`, or at the end. */
  readBuildLog(
    auth: VercelAuth,
    id: string,
    o: VercelCallOptions & {
      maxLines: number;
      onPage?: (linesSoFar: number) => void;
    },
  ): Promise<BuildLog>;
}

const DEPLOYMENT_ID = /^dpl_[A-Za-z0-9]{1,64}$/;
const PROJECT_ID = /^prj_[A-Za-z0-9]{1,64}$/;
// Never only dots: "." and ".." would be collapsed by URL resolution and change the path.
const PROJECT_NAME = /^(?!\.{1,2}$)[a-z0-9._-]{1,100}$/;
const MAX_EVENT_PAGES = 50;
const EVENT_PAGE_SIZE = 1000;
const LOG_EVENT_TYPES = new Set(["stdout", "stderr", "command"]);
/** Each collected line is cut to this many characters, so huge lines are not held in memory. */
export const MAX_LOG_LINE_CHARS = 1000;

function invalid(detail: string): VercelError {
  return new VercelError("invalid_input", { detail });
}

function iso(ms: number | null | undefined): string | null {
  if (ms === null || ms === undefined) return null;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toDeployment(raw: RawDeployment): VercelDeployment {
  const id = raw.uid ?? raw.id;
  const state = raw.readyState ?? raw.state ?? raw.status;
  if (id === undefined || id === "" || state === null || state === undefined || state === "") {
    throw new VercelError("upstream", { detail: "unexpected reply shape" });
  }
  return {
    id,
    projectId: raw.projectId ?? null,
    name: raw.name ?? null,
    state,
    target: raw.target ?? null,
    createdAt: iso(raw.created ?? raw.createdAt),
    readyAt: iso(raw.ready),
    url: raw.url ?? null,
    commitSha: raw.meta?.githubCommitSha ?? null,
    commitMessage: raw.meta?.githubCommitMessage ?? null,
    commitRef: raw.meta?.githubCommitRef ?? null,
    creator: raw.creator?.username ?? null,
    errorMessage: raw.errorMessage ?? null,
  };
}

function eventKey(event: RawEvent): string {
  const text = event.payload?.text ?? event.text ?? "";
  return `${event.payload?.id ?? event.id ?? ""}|${text}`;
}

export function createVercelClient(o: { baseUrl?: string; timeoutMs?: number } = {}): VercelClient {
  const baseUrl = o.baseUrl ?? DEFAULT_BASE_URL;
  const timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function get<T>(
    auth: VercelAuth,
    path: string,
    params: Record<string, string>,
    parse: (response: Response) => Promise<T>,
    signal: AbortSignal | undefined,
  ): Promise<T> {
    const url = new URL(path, baseUrl);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    if (auth.teamId !== null) url.searchParams.set("teamId", auth.teamId);
    const response = await send(
      url.toString(),
      {
        method: "GET",
        headers: {
          authorization: `Bearer ${auth.token}`,
          accept: "application/json",
          "user-agent": "devops-mcp-hub",
        },
      },
      timeoutMs,
      signal,
    );
    if (!response.ok) {
      const error = errorForStatus(response);
      discardBody(response);
      throw error;
    }
    return parse(response);
  }

  function checkDeploymentId(id: string): void {
    if (!DEPLOYMENT_ID.test(id)) throw invalid("bad deployment id");
  }

  return {
    async getProject(auth, idOrName, opts = {}) {
      if (!PROJECT_ID.test(idOrName) && !PROJECT_NAME.test(idOrName)) {
        throw invalid("bad project id or name");
      }
      return get(
        auth,
        `/v9/projects/${encodeURIComponent(idOrName)}`,
        {},
        async (r) => {
          const p = await readJson(r, projectSchema, opts.signal);
          return { id: p.id, name: p.name };
        },
        opts.signal,
      );
    },

    async listDeployments(auth, q, opts = {}) {
      if (!PROJECT_ID.test(q.projectId)) throw invalid("bad project id");
      if (!Number.isInteger(q.limit) || q.limit < 1 || q.limit > 100) throw invalid("bad limit");
      const params: Record<string, string> = { projectId: q.projectId, limit: String(q.limit) };
      if (q.target !== undefined) params["target"] = q.target;
      if (q.state !== undefined) params["state"] = q.state;
      if (q.until !== undefined) params["until"] = String(q.until);
      return get(
        auth,
        "/v7/deployments",
        params,
        async (r) => {
          const body = await readJson(r, deploymentListSchema, opts.signal);
          return {
            items: body.deployments.map(toDeployment),
            nextUntil: body.pagination.next ?? null,
          };
        },
        opts.signal,
      );
    },

    async getDeployment(auth, id, opts = {}) {
      checkDeploymentId(id);
      return get(
        auth,
        `/v13/deployments/${id}`,
        {},
        async (r) => toDeployment(await readJson(r, deploymentSchema, opts.signal)),
        opts.signal,
      );
    },

    async readBuildLog(auth, id, opts) {
      checkDeploymentId(id);
      if (!Number.isInteger(opts.maxLines) || opts.maxLines < 1) throw invalid("bad maxLines");
      const lines: string[] = [];
      const lineLengths: number[] = [];
      const done = (truncated: boolean): BuildLog => ({ lines, lineLengths, truncated });
      let since: number | undefined;
      let seen = new Set<string>();
      for (let page = 0; ; page += 1) {
        if (page >= MAX_EVENT_PAGES) return done(true);
        if (opts.signal?.aborted === true) throw new VercelError("cancelled");
        const params: Record<string, string> = {
          direction: "forward",
          limit: String(EVENT_PAGE_SIZE),
        };
        if (since !== undefined) params["since"] = String(since);
        const events = await get(
          auth,
          `/v3/deployments/${id}/events`,
          params,
          (r) => readJson(r, eventListSchema, opts.signal),
          opts.signal,
        );
        let lastCreated = since;
        let fresh = 0;
        const boundary = new Set<string>();
        for (const event of events) {
          const created = event.payload?.created ?? event.created ?? undefined;
          const key = eventKey(event);
          if (created !== undefined && since !== undefined) {
            // Older than the bound, or already seen at the bound: Vercel gave us a repeat.
            if (created < since || (created === since && seen.has(key))) continue;
          }
          fresh += 1;
          if (created !== undefined && (lastCreated === undefined || created > lastCreated)) {
            lastCreated = created;
            boundary.clear();
          }
          if (created !== undefined && created === lastCreated) boundary.add(key);
          const text = event.payload?.text ?? event.text;
          if (!LOG_EVENT_TYPES.has(event.type) || text === null || text === undefined) continue;
          for (const line of text.split("\n")) {
            if (lines.length >= opts.maxLines) return done(true);
            lines.push(line.length > MAX_LOG_LINE_CHARS ? line.slice(0, MAX_LOG_LINE_CHARS) : line);
            lineLengths.push(line.length);
          }
        }
        // Progress is a courtesy: a failing progress sink must not fail or stop the read.
        try {
          opts.onPage?.(lines.length);
        } catch {
          // ignored on purpose
        }
        const more = events.length >= EVENT_PAGE_SIZE;
        if (lines.length >= opts.maxLines) return done(more);
        if (!more) return done(false);
        // A full page we cannot move past (nothing new, or no timestamp): lines are missing.
        if (fresh === 0 || lastCreated === undefined) return done(true);
        if (lastCreated === since) {
          for (const key of boundary) seen.add(key);
        } else {
          seen = boundary;
        }
        since = lastCreated;
      }
    },
  };
}
