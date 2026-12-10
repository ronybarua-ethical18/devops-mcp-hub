// zod schemas for the Sentry replies the adapter reads (shapes in ADR 0009). Only the listed fields survive
// parsing: request bodies, cookies, headers, `user`, breadcrumbs, contexts and frame variables have no field.

import { z } from "zod/v4";

const nullableString = z.string().nullish();
const nullableNumber = z.number().nullish();

export const projectSchema = z.object({ id: z.string(), slug: z.string(), name: z.string() });

export const issueSchema = z.object({
  id: z.string(),
  shortId: z.string(),
  title: z.string(),
  culprit: nullableString,
  level: z.string(),
  status: z.string(),
  project: z.object({ id: z.string() }),
  firstSeen: z.string(),
  lastSeen: z.string(),
  // A string in Sentry's replies ("150"); a number is accepted too.
  count: z.union([z.string().regex(/^\d{1,18}$/), z.number().int().nonnegative()]),
  userCount: z.number().int().nonnegative(),
  firstRelease: z.object({ version: z.string() }).nullish(),
});
export type RawIssue = z.output<typeof issueSchema>;

export const issueListSchema = z.array(issueSchema);

const frameSchema = z.object({
  filename: nullableString,
  function: nullableString,
  module: nullableString,
  lineNo: nullableNumber,
  colNo: nullableNumber,
  inApp: z.boolean().nullish(),
  context: z.array(z.tuple([z.number(), z.string().nullable()])).nullish(),
});

export const exceptionDataSchema = z.object({
  values: z
    .array(
      z.object({
        type: nullableString,
        value: nullableString,
        stacktrace: z.object({ frames: z.array(frameSchema).nullish() }).nullish(),
      }),
    )
    .nullish(),
});

export const eventSchema = z.object({
  id: z.string(),
  dateCreated: z.string(),
  platform: nullableString,
  message: nullableString,
  release: z.object({ version: z.string() }).nullish(),
  tags: z.array(z.object({ key: z.string(), value: z.string() })).nullish(),
  // Only `type` is read here; an exception entry's `data` is parsed with exceptionDataSchema.
  entries: z.array(z.object({ type: z.string(), data: z.unknown() })),
});
export type RawEvent = z.output<typeof eventSchema>;
