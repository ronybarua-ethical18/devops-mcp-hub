// The only way screens read data. Every function is async and takes no user argument, so the real
// API (which reads the signed-in user itself) can replace each body without any screen changing.
import type {
  ApprovalRecord,
  AssistantDemo,
  ConnectedClient,
  Connection,
  Limit,
  Overview,
  PendingApproval,
  ProviderSlug,
  ToolCall,
  ToolGroup,
  Trace,
  TraceStep,
} from "@/lib/types";
import * as mock from "./mock";

export const PROVIDER_SLUGS: readonly ProviderSlug[] = ["github", "vercel", "sentry", "postgres"];

const PROVIDER_BY_SLUG: Record<ProviderSlug, Connection["provider"]> = {
  github: "GitHub",
  vercel: "Vercel",
  sentry: "Sentry",
  postgres: "PostgreSQL",
};

export function isProviderSlug(slug: string): slug is ProviderSlug {
  return (PROVIDER_SLUGS as readonly string[]).includes(slug);
}

export async function getCurrentUser(): Promise<{ name: string; initials: string }> {
  return mock.currentUser;
}

export async function getProject(): Promise<{ name: string; environment: string }> {
  return mock.project;
}

export async function getMcpLink(): Promise<string> {
  return mock.mcpLink;
}

export async function getOverview(): Promise<Overview> {
  return {
    latestDeploy: mock.latestDeploy,
    sentrySummary: mock.sentrySummary,
    investigations: mock.investigations,
    pendingCount: mock.pendingApprovals.length,
  };
}

export async function listConnections(): Promise<Connection[]> {
  return mock.connections;
}

export async function listConnectedClients(): Promise<ConnectedClient[]> {
  return mock.connectedClients;
}

/** The connection behind /connections/<slug>; null for a slug that names no provider. */
export async function getConnection(slug: string): Promise<Connection | null> {
  if (!isProviderSlug(slug)) return null;
  return mock.connections.find((c) => c.provider === PROVIDER_BY_SLUG[slug]) ?? null;
}

export async function listToolCalls(): Promise<ToolCall[]> {
  return mock.toolCalls;
}

/** The trace Activity shows: the newest one when no id is given, null when the id is unknown. */
export async function getTrace(id: string | undefined): Promise<Trace | null> {
  if (id === undefined) return mock.selectedTrace;
  return id === mock.selectedTrace.id ? mock.selectedTrace : null;
}

export async function getLandingTrace(): Promise<TraceStep[]> {
  return mock.landingTrace;
}

export async function listPendingApprovals(): Promise<PendingApproval[]> {
  return mock.pendingApprovals;
}

export async function listApprovalHistory(): Promise<ApprovalRecord[]> {
  return mock.approvalHistory;
}

export async function listToolGroups(): Promise<ToolGroup[]> {
  return mock.toolGroups;
}

export async function listLimits(): Promise<Limit[]> {
  return mock.limits;
}

export async function getAssistantDemo(): Promise<AssistantDemo> {
  return mock.assistant;
}
