/**
 * Where the OpenSkydive orb was dragged to, in CSS pixels of the app window.
 * Desktop test builds serve the UI from a new loopback port on each launch, so
 * this lives in the profile config instead of origin-scoped localStorage.
 */
export interface OpenSkydivePosition {
  x: number;
  y: number;
}

declare module './types.ts' {
  interface UserSettingsConfig {
    /** Saved OpenSkydive orb position. `null` in a PATCH clears it. */
    openSkydivePosition?: OpenSkydivePosition | null;
  }
}

const MAX_COORDINATE = 100_000;

export function parseOpenSkydivePosition(raw: unknown): OpenSkydivePosition | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const { x, y } = raw as Record<string, unknown>;
  const valid = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_COORDINATE;
  return valid(x) && valid(y) ? { x: Math.round(x), y: Math.round(y) } : undefined;
}
