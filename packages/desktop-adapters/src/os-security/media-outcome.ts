import { z } from "zod";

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
export function mediaOutcome(body: unknown, jobId: string): "SUCCEEDED" | "FAILED" | undefined {
  const data = body as { jobs?: unknown; job?: unknown } | null;
  if (!data || ("job" in Object(data)) === ("jobs" in Object(data))) return;
  const rows = data.job ? [data.job] : data.jobs;
  if (!Array.isArray(rows) || rows.length > 512) return;
  const matches = rows.filter(row => typeof row?.id === "string" && typeof row.modality === "string" &&
    "opengame/" + row.modality + "/" + row.id === jobId);
  if (matches.length !== 1) return;
  const job = result.safeParse(matches[0]).data;
  if (job?.state === "failed") return "FAILED";
  if (job?.libraryAssets?.length) return "SUCCEEDED";
}
