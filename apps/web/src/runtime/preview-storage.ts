/** Local preview progress only. Never exposes the host's storage namespace. */
import { PREVIEW_STORAGE_MAX_CHARS } from '@open-design/design-renderer/preview-storage-bridge';
export { PREVIEW_STORAGE_MAX_CHARS, buildPreviewStorageBridge } from '@open-design/design-renderer/preview-storage-bridge';
const PREFIX = 'od:artifact-local-storage:v1:';
export type PreviewStorageSnapshot = Record<string, string>;

export function previewStorageKey(authority: string | null, project: string, file: string): string | null {
  return authority ? PREFIX + JSON.stringify([authority, project, file]) : null;
}

export function validatePreviewStorage(value: unknown): PreviewStorageSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const result = Object.create(null) as PreviewStorageSnapshot;
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== 'string') return null;
    result[key] = item;
  }
  return JSON.stringify(result).length <= PREVIEW_STORAGE_MAX_CHARS ? result : null;
}

export function readPreviewStorage(key: string | null): PreviewStorageSnapshot {
  if (!key) return {};
  try {
    return validatePreviewStorage(JSON.parse(window.localStorage.getItem(key) ?? '{}')) ?? {};
  } catch { return {}; }
}

export function savePreviewStorageMessage(
  event: MessageEvent,
  frameWindow: Window | null,
  generation: string,
  key: string | null,
): boolean {
  if (!key || !frameWindow || event.source !== frameWindow) return false;
  const message = event.data;
  if (message?.type !== 'od:preview-local-storage' || message.generation !== generation) return false;
  const snapshot = validatePreviewStorage(message.values);
  if (!snapshot) return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(snapshot));
    return true;
  } catch { return false; }
}
