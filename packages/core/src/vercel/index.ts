// Public entry of the core Vercel services: the read service, the connect flow, their result types and errors.
// Input helpers stay internal; the excerpt function and its limits are exported for tests and docs.

export {
  createVercelReadService,
  MAX_FULL_LINE_CHARS,
  MAX_FULL_LINES,
  MAX_LINE_CHARS,
} from "./service.js";
export type {
  BuildLogExcerpt,
  DeploymentDetail,
  DeploymentList,
  FullBuildLog,
  ProjectList,
  VercelReadDeps,
  VercelReadService,
} from "./service.js";
export type { DeploymentState } from "./input.js";
export { excerpt, TAIL_LINES, WINDOW_AFTER, WINDOW_BEFORE } from "./log-window.js";
export { VercelReadError } from "./errors.js";
export type { VercelReadErrorKind } from "./errors.js";
export { connectVercel, MAX_CONNECT_PROJECTS } from "./connect.js";
export type { ConnectVercelDeps } from "./connect.js";
