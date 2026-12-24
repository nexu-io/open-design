import { z } from "zod";

export const JOB_STATES = [
  "QUEUED",
  "RUNNING",
  "CANCELLING",
  "SUCCEEDED",
  "FAILED",
  "CANCELLED",
  "INTERRUPTED_RETRYABLE",
  "NEEDS_RESOLUTION",
] as const;

export type JobState = (typeof JOB_STATES)[number];

export interface JobResolutionInfo {
  readonly reason: "active_cloud_job" | "revision_conflict";
  readonly localArtifactRetained: true;
  readonly retentionExpiresAtMs: number;
  readonly expectedRevision?: string | undefined;
}

export interface JobRecord {
  readonly jobId: string;
  readonly idempotencyKey: string;
  readonly kind: string;
  readonly state: JobState;
  readonly seq: number;
  readonly progress?: number | undefined;
  readonly resolution?: JobResolutionInfo | undefined;
}

export interface JobChangedEvent {
  readonly jobId: string;
  readonly seq: number;
}

export const JobResolutionInfoSchema: z.ZodType<JobResolutionInfo> = z.strictObject({
  reason: z.enum(["active_cloud_job", "revision_conflict"]),
  localArtifactRetained: z.literal(true),
  retentionExpiresAtMs: z.number().int().positive(),
  expectedRevision: z.string().min(1).optional(),
}) as z.ZodType<JobResolutionInfo>;

export const JobRecordSchema: z.ZodType<JobRecord> = z
  .strictObject({
    jobId: z.string().min(1),
    idempotencyKey: z.string().min(8),
    kind: z.string().min(1),
    state: z.enum(JOB_STATES),
    seq: z.number().int().nonnegative(),
    progress: z.number().min(0).max(1).optional(),
    resolution: JobResolutionInfoSchema.optional(),
  })
  .refine(
    (record) => record.state !== "NEEDS_RESOLUTION" || record.resolution !== undefined,
    "NEEDS_RESOLUTION jobs must include resolution metadata retaining the local artifact",
  ) as z.ZodType<JobRecord>;

export const JobChangedEventSchema: z.ZodType<JobChangedEvent> = z.strictObject({
  jobId: z.string().min(1),
  seq: z.number().int().nonnegative(),
});
