// Zod schemas for the Vercel replies the adapter reads. Everything beyond an id and a state is
// optional, because a non-owner gets a reduced deployment view; unknown fields are ignored.

import { z } from "zod/v4";

const str = z.string().nullish();

export const projectSchema = z.object({ id: z.string(), name: z.string() });

/** One deployment as the list (`uid`, `created`) or `/v13` (`id`, `createdAt`) returns it. */
export const deploymentSchema = z.object({
  uid: z.string().optional(),
  id: z.string().optional(),
  name: str,
  projectId: str,
  state: str,
  readyState: str,
  status: str,
  target: str,
  created: z.number().nullish(),
  createdAt: z.number().nullish(),
  ready: z.number().nullish(),
  url: str,
  errorMessage: str,
  meta: z
    .object({
      githubCommitSha: str,
      githubCommitMessage: str,
      githubCommitRef: str,
    })
    .nullish(),
  creator: z.object({ username: str }).nullish(),
});
export type RawDeployment = z.infer<typeof deploymentSchema>;

export const deploymentListSchema = z.object({
  deployments: z.array(deploymentSchema),
  pagination: z.object({ next: z.number().nullish() }),
});

const eventSchema = z.object({
  type: z.string(),
  created: z.number().nullish(),
  text: z.string().nullish(),
  id: z.string().nullish(),
  payload: z
    .object({
      text: z.string().nullish(),
      created: z.number().nullish(),
      id: z.string().nullish(),
    })
    .nullish(),
});
export type RawEvent = z.infer<typeof eventSchema>;

export const eventListSchema = z.array(eventSchema);
