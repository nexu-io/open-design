import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { parseOpenSkydivePosition, type OpenSkydivePosition } from '@shared/openskydive-position';
import { api } from '../../api/client';
import { useAppStore } from '../../store/useAppStore';

type Position = OpenSkydivePosition | null;

// A drag or reset the server has not confirmed yet, with the profile value it
// replaced. The next launch on this origin retries it only if the profile still
// holds that value, so it never undoes a newer move made on another port.
const PENDING = 'openSkydivePositionPending';
let profileValue: Position | undefined;

function readPending(): { value: Position; base: unknown } | undefined {
  try {
    const raw = useAppStore.getState().preferences.get(PENDING);
    if (!raw) return undefined;
    const { value, base } = JSON.parse(raw) as { value?: unknown; base?: unknown };
    const parsed = value === null ? null : parseOpenSkydivePosition(value);
    return parsed === undefined ? undefined : { value: parsed, base };
  } catch {
    // fail-open: unreadable storage or a damaged marker means nothing is pending.
    return undefined;
  }
}

function writePending(value: string, only?: string) {
  try {
    const { preferences } = useAppStore.getState();
    if (only === undefined || preferences.get(PENDING) === only) preferences.set(PENDING, value);
  } catch {
    // fail-open: without storage the save below is simply not retried.
  }
}

// Desktop test builds serve the UI from a new loopback port on each launch, so
// origin-scoped localStorage is only a cache. The profile settings keep the position.
export async function saveOpenSkydivePosition(position: Position, migrated = false) {
  const marker = JSON.stringify({ value: position, base: profileValue === undefined ? 'unset' : profileValue });
  if (!migrated) writePending(marker);
  try {
    const saved = await api.updateSettings({ openSkydivePosition: position },
      migrated ? { uiPreferenceSource: 'migrated' } : undefined);
    profileValue = saved.openSkydivePosition;
    // A 200 can still skip the write (for example an unreadable config). Only a
    // stored value that matches clears the marker, unless a newer drag replaced it.
    if (!migrated && JSON.stringify(saved.openSkydivePosition) === JSON.stringify(position)) writePending('', marker);
    // Merge only this field so a concurrent settings change is never undone.
    useAppStore.setState(state => ({ userSettings: { ...state.userSettings, openSkydivePosition: saved.openSkydivePosition } }));
  } catch {
    // fail-open: the orb stays put; the pending marker retries on the next launch.
  }
}

/**
 * Keeps a position saved in a larger window reachable in a smaller one, as the
 * resize handler does. The HUD is never wider than the 320px capsule, even
 * before its stylesheet has loaded.
 */
export function clampOpenSkydivePosition({ x, y }: OpenSkydivePosition, hudWidth: number) {
  const half = Math.min(hudWidth || 260, 320) / 2;
  return {
    x: Math.max(half + 12, Math.min(window.innerWidth - half - 12, x)),
    y: Math.max(8, Math.min(window.innerHeight - 62, y)),
  };
}

/**
 * Reads the profile position once on mount and applies it unless the user has
 * touched the orb. A position only this origin knew (0.1.2/0.1.3) is backfilled
 * as a migration, which never overrides a saved or reset value, and an
 * unconfirmed drag or reset from this origin is retried. Nothing happens if the
 * settings cannot be read. Returns a callback that records a drag or reset.
 */
export function useProfilePillPosition(
  local: Position,
  apply: (position: Position) => void,
  hud: RefObject<HTMLElement | null>,
) {
  const settled = useRef(false);
  const latest = useRef({ local, apply, hud });
  latest.current = { local, apply, hud };
  useEffect(() => {
    let live = true;
    // Pressing the orb wins over a slow settings response, before any drag threshold.
    const touch = (event: PointerEvent) => {
      if (event.target instanceof Node && latest.current.hud.current?.contains(event.target)) settled.current = true;
    };
    window.addEventListener('pointerdown', touch, true);
    api.getSettings().then(settings => {
      if (!live) return;
      if (profileValue === undefined) profileValue = settings.openSkydivePosition;
      if (settled.current) return;
      settled.current = true;
      const { apply, hud, local } = latest.current;
      const clamp = (position: OpenSkydivePosition) => clampOpenSkydivePosition(position, hud.current?.offsetWidth ?? 0);
      const pending = readPending();
      const retry = pending && JSON.stringify(pending.base) === JSON.stringify(profileValue === undefined ? 'unset' : profileValue);
      if (pending && !retry) writePending('');
      const saved = retry ? pending.value : settings.openSkydivePosition;
      if (retry) void saveOpenSkydivePosition(pending.value);
      if (saved !== undefined) return apply(saved && clamp(saved));
      if (!local) return;
      apply(clamp(local));
      void saveOpenSkydivePosition(clamp(local), true);
    }, () => {
      // fail-open: without readable settings keep this origin's cached position.
    });
    return () => {
      live = false;
      window.removeEventListener('pointerdown', touch, true);
    };
  }, []);
  return useCallback((position: Position) => {
    settled.current = true;
    void saveOpenSkydivePosition(position);
  }, []);
}
