import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const target = { chatId: id, turnId: id };
export type LocalEngine = "codex" | "claude" | "antigravity";
export type LocalRuntimeMode = "approval-required" | "auto-accept-edits" | "auto" | "full-access";
export type LocalStartInput = {
  engine?: LocalEngine | undefined;
  permissionMode?: LocalRuntimeMode | undefined;
  chatId: string; requestId: string; prompt: string; model?: string | undefined; reasoning?: string | undefined;
  attachments?: { id: string; kind: string; title: string; versionId?: string | undefined }[] | undefined;
};
export type LocalTarget = { chatId: string; turnId: string };
export const LocalStart: z.ZodType<LocalStartInput> = z.strictObject({
  engine: z.enum(["codex", "claude", "antigravity"]).optional(),
  permissionMode: z.enum(["approval-required", "auto-accept-edits", "auto", "full-access"]).optional(),
  chatId: id, requestId: id, prompt: z.string().min(1).max(65536),
  model: z.string().regex(/^[a-zA-Z0-9._-]{1,100}$/).optional(),
  reasoning: z.enum(["default", "none", "minimal", "low", "medium", "high", "xhigh"]).optional(),
  attachments: z.array(z.strictObject({
    id: z.string().min(1).max(256), kind: id, title: z.string().max(512), versionId: id.optional(),
  })).max(16).optional(),
});
export const LocalStop: z.ZodType<LocalTarget> = z.strictObject(target);
export const LocalApprove: z.ZodType<LocalTarget & { approvalId: string; allow: boolean }> = z.strictObject({ ...target, approvalId: id, allow: z.boolean() });
export const LocalReplay: z.ZodType<LocalTarget & { afterSeq: number }> = z.strictObject({ ...target, afterSeq: z.int().nonnegative() });
