import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const target = { chatId: id, turnId: id };
export type LocalEngine = "codex" | "claude" | "antigravity";
export type LocalRuntimeMode = "full-access";
export type LocalStartInput = {
  engine: LocalEngine;
  permissionMode?: LocalRuntimeMode | undefined;
  chatId: string; requestId: string; prompt: string; model?: string | undefined; reasoning?: string | undefined;
  attachments?: { id: string; kind: string; title: string; versionId?: string | undefined; assetId?: string | undefined }[] | undefined;
};
export type LocalTarget = { chatId: string; turnId: string };
export const LocalStart: z.ZodType<LocalStartInput> = z.strictObject({
  engine: z.enum(["codex", "claude", "antigravity"]),
  permissionMode: z.literal("full-access").optional(),
  chatId: id, requestId: id, prompt: z.string().max(65536).refine(value => !!value.trim()),
  model: z.string().regex(/^[a-zA-Z0-9._-]{1,100}$/).optional(),
  reasoning: z.enum(["default", "none", "minimal", "low", "medium", "high", "xhigh"]).optional(),
  attachments: z.array(z.strictObject({
    id: z.string().min(1).max(200), title: z.string().max(512), versionId: id.optional(), assetId: id.optional(),
    kind: z.enum(["motion-project", "game-project", "design-project", "asset", "file", "skill", "motion-template"]),
  })).max(16).optional(),
});
export const LocalStop: z.ZodType<LocalTarget> = z.strictObject(target);
export const LocalReplay: z.ZodType<LocalTarget & { afterSeq: number }> = z.strictObject({ ...target, afterSeq: z.int().nonnegative() });
