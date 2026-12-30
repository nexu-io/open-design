import { z } from "zod";

// Studio publishes window.odDraftsV1 on its top-level page. The shell reads it
// before a window closes, so an answer carries no text, project or account.
export interface DraftStatus {
  readonly state: "saved" | "saving" | "unsaved" | "unknown";
  // Counts local edits in this document.
  readonly revision: number;
  // Reopening the same account restores the content. Another account cannot.
  readonly localOnly?: true | undefined;
}

export const DraftStatusSchema: z.ZodType<DraftStatus> = z.strictObject({
  state: z.enum(["saved", "saving", "unsaved", "unknown"]),
  revision: z.number().int().nonnegative(),
  localOnly: z.literal(true).optional(),
});
