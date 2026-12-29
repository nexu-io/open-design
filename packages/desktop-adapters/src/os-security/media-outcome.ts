import { z } from "zod";
import type { JobObservation } from "@open-design/desktop-core";

const saved = z.object({ assetId: z.string().min(1), versionId: z.string().min(1) });
const result = z.object({
  id: z.string().min(1).max(256),
  modality: z.enum(["image", "video"]),
  state: z.enum(["completed", "failed"]),
  savePending: z.literal(false).optional(),
  library: z.object({ conversationId: z.never().optional() }).optional(),
  libraryAssets: z.array(saved).optional(),
});

// Extract just an outcome. Never retain the model, prompt, output paths or URLs.
// Ignore unrelated and unversioned rows before testing for duplicate IDs.
export function mediaObservation(body: unknown, jobId: string): JobObservation | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return;
  if (("job" in body) === ("jobs" in body)) return;
  const rows = "job" in body ? [body.job] : "jobs" in body ? body.jobs : undefined;
  if (!Array.isArray(rows) || rows.length > 512) return;
  const matches = rows.filter(row => Number.isSafeInteger(row?.updatedAt) && row.updatedAt >= 0 &&
    typeof row.id === "string" && typeof row.modality === "string" && "opengame/" + row.modality + "/" + row.id === jobId);
  if (!matches.length) return;
  if (matches.length !== 1) return { state: null, conflict: true, updatedAt: Math.max(...matches.map(row => row.updatedAt)) };
  const row = matches[0];
  const job = result.safeParse(row).data;
  const state = job?.state === "failed" ? "FAILED" : job?.libraryAssets?.length ? "SUCCEEDED" : null;
  return { state, updatedAt: row.updatedAt };
}

export function mediaOutcome(body: unknown, jobId: string): JobObservation["state"] | undefined {
  return mediaObservation(body, jobId)?.state;
}
