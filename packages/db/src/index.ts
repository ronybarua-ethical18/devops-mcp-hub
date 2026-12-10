// The public face of the db package: everything other packages may import from @hub/db.
// Only safe entry points are exported (forOrg, createPrisma, warmUp, createIdentityRepo, key parsing); internals stay private.
export { createPrisma, warmUp } from "./client.js";
export { parseMasterKey, type MasterKey } from "./crypto/envelope.js";
export { forOrg, type OrgRepositories, type RepoDeps } from "./repositories/index.js";
export type { AuditEventInput, AuditRepo } from "./repositories/audit.js";
export type { ConnectionsRepo, RepoConnection } from "./repositories/connections.js";
export type { GithubInstallsRepo } from "./repositories/github-installs.js";
export type { VercelConnectsRepo, VercelProject } from "./repositories/vercel-connects.js";
export type { SentryConnectsRepo, SentryProjectRef } from "./repositories/sentry-connects.js";
export {
  createIdentityRepo,
  type CallerIdentity,
  type IdentityRepo,
} from "./repositories/identity.js";
export type { CredentialsRepo, RevealContext } from "./repositories/credentials.js";
export type {
  ActiveIntegration,
  IntegrationsRepo,
  ProviderName,
} from "./repositories/integrations.js";
export { TenantViolationError } from "./tenant/scope.js";
export type { PrismaClient } from "./generated/client.js";
