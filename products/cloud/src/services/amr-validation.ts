import { z } from 'zod';

// Tracking uses only documented field names and fixed reason codes.
// SDK issues use dotted paths. The HTTP adapter also sees arrays of path segments.
const FIELDS = new Set([
  'model', 'prompt', 'operation', 'size', 'output', 'aspect_ratio', 'quality', 'n',
  'ratio', 'resolution', 'duration', 'generate_audio', 'images', 'videos', 'seed',
  'watermark', 'output_format', 'omni_reference_task_type', 'references', 'voice',
  'voice_id', 'speed', 'format', 'audio', 'image_asset_ids', 'pending_assets',
  'audios', 'dynamic_range', 'enhance_prompt', 'return_last_frame', 'negative_prompt',
  'prompt_extend', 'draft', 'callback_url', 'draft_task_id', 'mask_asset_id', 'markup_asset_id', 'web_search', 'thinking_level',
]);

function fieldPath(raw: unknown) {
  const parts = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split('.') : [];
  const index = parts[0] === 'request' || parts[0] === 'parameters' ? 1 : 0;
  return { parts, index };
}

function nestedReference(raw: unknown): boolean {
  const { parts, index } = fieldPath(raw);
  const root = parts[index];
  if (typeof root !== 'string') return false;
  const field = root.trim().toLowerCase();
  return /^(images|videos)(?:\.|\[)/.test(field)
    || ((field === 'images' || field === 'videos') && parts.length > index + 1);
}

function fieldName(raw: unknown): string | undefined {
  const { parts, index } = fieldPath(raw);
  const key = parts[index] === 'output' && parts[index + 1] ? parts[index + 1] : parts[index];
  if (typeof key !== 'string') return undefined;
  const field = key.trim().toLowerCase();
  return FIELDS.has(field) ? field : undefined;
}

const REASONS = new Map([
  ['size conflicts with structured output', 'size_conflicts_with_output'],
  ['blank or conflicting output setting', 'blank_or_conflicting_output'],
  ['conflicting audio settings', 'conflicting_audio_settings'],
  ['invalid or conflicting prompt', 'invalid_or_conflicting_prompt'],
  ['unsupported quality for model', 'unsupported_quality'],
  ['too many input images', 'reference_limit_exceeded'],
  ['prompt is required', 'prompt_required'],
  ['prompt too long', 'prompt_too_long'],
  ['missing or unsupported voice', 'unsupported_voice'],
  ['unsupported voice', 'unsupported_voice'],
]);

// Display only. Accept bounded prompt guidance with a provider-supplied limit,
// never arbitrary exception text or echoed input. Codes alone drive retries.
const promptGuidance = z.union([
  z.string().regex(/^String should have at most [\d,]+ characters?\.?$/i),
  z.string().regex(/^(?:the |music |parameters\.)?prompt (?:length )?(?:must be at most|cannot exceed|must not exceed|exceeds (?:the )?maximum length of) [\d,]+ characters?\.?$/i),
  z.string().regex(/^prompt (?:is )?too long(?:[.:, (]+max(?:imum)?(?: length)?(?: is| of)?[: ]+[\d,]+ characters?\)?)?[.!]?$/i),
  z.string().regex(/^提示词(?:长度)?(?:不能超过|最多|不得超过) *[\d,]+ *个?字符[。！]?$/),
]);

function validationHint(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 240) return;
  const text = value.trim();
  if (REASONS.has(text.toLowerCase())) return text;
  return promptGuidance.safeParse(text).data;
}

export function readAmrValidation(body: Record<string, unknown>, error?: Record<string, unknown>) {
  const params = new Set<string>();
  const limit = 16;
  const issues = [
    ...(Array.isArray(body.issues) ? body.issues.slice(0, limit + 1) : []),
    ...(Array.isArray(error?.issues) ? error.issues.slice(0, limit + 1) : []),
  ];
  // Only whole parameters may be adapted. Keep nested diagnostics redacted,
  // but never interpret a bad asset as an unsupported reference collection.
  // If diagnostics are truncated, a later issue may also reject an asset.
  let unsafeVideoAdaptation = issues.length > limit
    || [error?.param, body.param, body.invalidParam].some(nestedReference);
  let invalidReason: string | undefined;
  let validationMessage: string | undefined;
  for (const issue of issues.slice(0, limit)) {
    if (!issue || typeof issue !== 'object') continue;
    unsafeVideoAdaptation ||= [issue.path, issue.param, issue.field].some(nestedReference);
    const field = fieldName(issue.path) ?? fieldName(issue.param) ?? fieldName(issue.field);
    if (!field) continue;
    if (!params.size) invalidReason = REASONS.get(issue.message);
    if (field === 'prompt') validationMessage ??= validationHint(issue.message);
    params.add(field);
  }
  // The SDK derives invalidParam from the first path segment. A nested
  // output.resolution issue must not also count as an output rejection.
  for (const value of [error?.param, body.param, params.size ? undefined : body.invalidParam]) {
    const field = fieldName(value);
    if (field) params.add(field);
  }
  if (params.values().next().value === 'model' &&
      (body.invalidReason === 'model_unavailable' || body.invalidReason === 'model_edits_unsupported')) {
    invalidReason = body.invalidReason;
  }
  for (const detail of [error?.detail, body.detail]) {
    if (!Array.isArray(detail)) continue;
    for (const item of detail.slice(0, limit)) {
      if (item?.type === 'string_too_long') validationMessage ??= validationHint(item.msg);
    }
  }
  validationMessage ??= validationHint(error?.message) ?? validationHint(body.message) ?? validationHint(body.error_message);
  return {
    ...(validationMessage ? { validationMessage } : {}),
    ...(unsafeVideoAdaptation ? { unsafeVideoAdaptation } : {}),
    ...(params.size ? { invalidParams: [...params] } : {}),
    ...(invalidReason ? { invalidReason } : {}),
  };
}
