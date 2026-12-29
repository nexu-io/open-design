// Shared by the browser and both stability-signal routes. Never accept free-form codes.
const studios = ['motion', 'design'] as const;
const saveModes = ['autosave', 'manual', 'visual', 'commit'] as const;
const failureCodes = [
  'CONFLICT', 'UNAUTHORIZED', 'FORBIDDEN', 'NOT_FOUND', 'LOCKED',
  'RATE_LIMITED', 'SERVER_ERROR', 'NETWORK_ERROR', 'REQUEST_REJECTED',
  'SYNC_LATEST_DISCARDED', 'REVOKED_DRAFT_RECOVERY_FAILED', 'UNKNOWN',
] as const;

export type EditorStabilityStudio = typeof studios[number];
export type EditorSaveMode = typeof saveModes[number];
export type EditorSaveFailureCode = typeof failureCodes[number];

export function isEditorStudio(value: unknown): value is EditorStabilityStudio {
  return studios.some(studio => studio === value);
}

export function isEditorSaveMode(value: unknown): value is EditorSaveMode {
  return saveModes.some(mode => mode === value);
}

export function isEditorFailureCode(value: unknown): value is EditorSaveFailureCode {
  return failureCodes.some(code => code === value);
}

export function isEditorStatus(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599;
}

export function isSaveAbort(error: unknown): boolean {
  // Fetch aborts may be wrapped in a StudioSaveNetworkError.
  for (let depth = 0; depth < 8 && error && typeof error === 'object'; depth++) {
    if ('name' in error && error.name === 'AbortError') return true;
    error = 'cause' in error ? error.cause : undefined;
  }
  return false;
}

export type EditorDraftLostContext = {
  studio: EditorStabilityStudio;
  save_mode: EditorSaveMode;
  error_code: EditorSaveFailureCode;
  status_code: number | null;
  unsaved_changes_lost: true;
  client_build_sha: string | null;
};

export function isEditorDraftLostContext(value: unknown): value is EditorDraftLostContext {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const ctx = value as Record<string, unknown>;
  return Object.keys(ctx).length === 6 &&
    isEditorStudio(ctx.studio) && isEditorSaveMode(ctx.save_mode) &&
    isEditorFailureCode(ctx.error_code) && ctx.unsaved_changes_lost === true &&
    (ctx.status_code === null || isEditorStatus(ctx.status_code)) &&
    (ctx.client_build_sha === null ||
      (typeof ctx.client_build_sha === 'string' && /^[0-9a-f]{7}$/.test(ctx.client_build_sha)));
}
