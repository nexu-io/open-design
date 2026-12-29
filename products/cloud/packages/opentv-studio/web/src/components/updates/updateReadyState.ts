// A downloaded and verified desktop update. `dismissed` only hides the notice.
export interface UpdateReadyState { version: string; dismissed: boolean; exhausted?: true }

export function parseUpdateReady(value: unknown): UpdateReadyState | null {
  if (!value || typeof value !== 'object') return null;
  const { version, dismissed, exhausted } = value as Record<string, unknown>;
  return typeof version === 'string' && /^v?\d+\.\d+\.\d+[\w.+-]{0,48}$/.test(version) && typeof dismissed === 'boolean'
    ? { version, dismissed, ...(dismissed && exhausted === true && { exhausted: true as const }) } : null;
}
