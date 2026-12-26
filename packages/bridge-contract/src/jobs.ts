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

const identifier = z.string().min(1).max(256).regex(/^[^\u0000-\u001f\u007f]+$/);

export const JobResolutionInfoSchema: z.ZodType<JobResolutionInfo> = z.strictObject({
  reason: z.enum(["active_cloud_job", "revision_conflict"]),
  localArtifactRetained: z.literal(true),
  retentionExpiresAtMs: z.number().int().positive(),
  expectedRevision: identifier.optional(),
}) as z.ZodType<JobResolutionInfo>;

export const JobRecordSchema: z.ZodType<JobRecord> = z
  .strictObject({
    jobId: identifier,
    idempotencyKey: identifier.min(8),
    kind: identifier,
    state: z.enum(JOB_STATES),
    seq: z.number().int().nonnegative(),
    progress: z.number().min(0).max(1).optional(),
    resolution: JobResolutionInfoSchema.optional(),
  })
  .refine(
    (record) => (record.state === "NEEDS_RESOLUTION") === (record.resolution !== undefined),
    "NEEDS_RESOLUTION jobs must include resolution metadata retaining the local artifact",
  )
  .refine(
    (record) => record.state !== "SUCCEEDED" || record.progress === undefined || record.progress === 1,
    "SUCCEEDED jobs cannot carry partial progress < 1",
  ) as z.ZodType<JobRecord>;

export const JobChangedEventSchema: z.ZodType<JobChangedEvent> = z.strictObject({
  jobId: identifier,
  seq: z.number().int().nonnegative(),
});

// Host-to-page events carry no jobs, account data or commands.
export type JobSignal = "od-jobs-v1-ready" | "od-jobs-v1-reconcile";

export type JobReport = Readonly<Pick<JobRecord, "jobId" | "state" | "seq" | "progress">>;

export const JobReportSchema: z.ZodType<JobReport> = z.strictObject({
  jobId: identifier.regex(/^opengame\/(image|video)\/.+$/),
  state: z.enum(JOB_STATES).exclude(["NEEDS_RESOLUTION"]),
  seq: z.int().nonnegative(),
  progress: z.number().min(0).max(1).optional(),
}).refine(report => report.state !== "SUCCEEDED" || report.progress === undefined || report.progress === 1);

// Exact destinations across the two Studio mounts. Home can carry shell
// evidence but can never be a report destination.
const destinations = [
  "/create/text-to-image", "/create/image-edit", "/create/remove-background", "/create/image-blend", "/create/relight",
  "/create/text-to-video", "/create/image-to-video", "/create/video-camera-control", "/create/video-multi-shot",
  "/design/text-to-image", "/design/image-edit", "/design/remove-background", "/design/image-blend", "/design/relight",
  "/cinema/text-to-video", "/cinema/image-to-video", "/cinema/video-camera-control", "/cinema/video-multi-shot",
];
export const JOB_REPORT_DOCUMENTS: readonly string[] = Object.freeze(destinations.flatMap(path => [
  "https://apps.open-design.ai" + path, "https://open-design.ai/studio" + path,
]));
