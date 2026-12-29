/**
 * Shared client-side reactive store for OpenGame Live Tuning.
 * Synchronizes the Left-pane InlineTuningCard, Right-pane GameTuningDrawer,
 * Gateway tuning draft/commit endpoints, and the live game preview iframe via omBridge.
 */
import { useSyncExternalStore } from 'react';
import { gameFetch, onGameApiDispose } from '../gameHostBoundary/api';
import {
  computeTuningDiffs,
  deriveTuningStep,
  roundToStep,
  valuesEqual,
  type GameTuningPatch,
  type GameTuningPreset,
  type GameTuningScalar,
  type GameTuningSource,
  type GameTuningState,
  type SuperAgentTuningCard,
} from '../../../shared/game-tuning';

export interface GameTuningBridgeHandle {
  postSet: (id: string, value: GameTuningScalar) => void;
  postBatch: (values: Record<string, GameTuningScalar>) => void;
}

export interface GameTuningSession {
  gameId: string;
  loading: boolean;
  saving: boolean;
  drawerOpen: boolean;
  bridgeReady: boolean;
  state: GameTuningState | null;
  flashIds: ReadonlySet<string>;
  animatedFrom: Readonly<Record<string, GameTuningScalar>>;
  error?: string;
}

const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_RECORD: Readonly<Record<string, GameTuningScalar>> = {};
const RECENT_CARD_ANIMATION_WINDOW_MS = 30_000;

const sessions = new Map<string, GameTuningSession>();
const bridges = new Map<string, Set<GameTuningBridgeHandle>>();
const listeners = new Set<() => void>();
const animTokens = new Map<string, number>();
const animFrames = new Map<string, number>();
const pendingAnimTargets = new Map<string, Record<string, GameTuningScalar>>();
const flashTimers = new Map<string, ReturnType<typeof setTimeout>>();
const mutationSeq = new Map<string, number>();
const syncedAgentCards = new Set<string>();
const inflightLoads = new Map<string, Promise<GameTuningState | null>>();
/** Last started load/commit per game, so a superseded response never clears a newer operation's flags. */
const loadTokens = new Map<string, number>();
const saveTokens = new Map<string, number>();
let cleanupRegistered = false;
let nextOperation = 0;

function nextSeq(gameId: string): number {
  return claimToken(mutationSeq, gameId);
}

function claimToken(tokens: Map<string, number>, gameId: string): number {
  const next = ++nextOperation;
  tokens.set(gameId, next);
  return next;
}

function ownsToken(tokens: Map<string, number>, gameId: string, token: number): boolean {
  return tokens.get(gameId) === token;
}

function cancelAnimation(gameId: string) {
  animTokens.set(gameId, (animTokens.get(gameId) ?? 0) + 1);
  const prevRaf = animFrames.get(gameId);
  if (prevRaf !== undefined && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(prevRaf);
    animFrames.delete(gameId);
  }
  pendingAnimTargets.delete(gameId);
}

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getOrCreateSession(gameId: string): GameTuningSession {
  ensureTuningCleanup();
  let existing = sessions.get(gameId);
  if (!existing) {
    existing = {
      gameId,
      loading: false,
      saving: false,
      drawerOpen: false,
      bridgeReady: false,
      state: null,
      flashIds: EMPTY_SET,
      animatedFrom: EMPTY_RECORD,
    };
    sessions.set(gameId, existing);
  }
  return existing;
}

function updateSession(gameId: string, updater: (prev: GameTuningSession) => GameTuningSession) {
  const prev = getOrCreateSession(gameId);
  const next = updater(prev);
  if (next !== prev) {
    sessions.set(gameId, next);
    emit();
  }
  return next;
}

function postSetToBridges(gameId: string, id: string, value: GameTuningScalar) {
  const handles = bridges.get(gameId);
  if (!handles?.size) return;
  for (const handle of handles) {
    try { handle.postSet(id, value); } catch { /* ignore detached frame */ }
  }
}

function postBatchToBridges(gameId: string, values: Record<string, GameTuningScalar>) {
  const handles = bridges.get(gameId);
  if (!handles?.size || !Object.keys(values).length) return;
  for (const handle of handles) {
    try { handle.postBatch(values); } catch { /* ignore detached frame */ }
  }
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function ensureTuningCleanup() {
  if (!cleanupRegistered) {
    cleanupRegistered = true;
    onGameApiDispose(() => {
      cleanupRegistered = false;
      clearTuningSessions();
    });
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  ensureTuningCleanup();
  const res = await gameFetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((body as { error?: string })?.error || `Request failed (${res.status})`);
  }
  return body as T;
}

function applyServerState(
  gameId: string,
  nextState: GameTuningState,
  pushLiveToIframe: boolean,
  options?: { expectedSeq?: number; keepAnimationToken?: number },
) {
  if (options?.expectedSeq !== undefined && options.expectedSeq !== (mutationSeq.get(gameId) ?? 0)) {
    return false;
  }
  const keepMidGlide = options?.keepAnimationToken !== undefined
    && animTokens.get(gameId) === options.keepAnimationToken
    && animFrames.has(gameId);

  if (!keepMidGlide) {
    cancelAnimation(gameId);
  }

  updateSession(gameId, prev => ({
    ...prev,
    state: keepMidGlide && prev.state?.available
      ? {
          ...nextState,
          liveValues: prev.state.liveValues,
          dirtyCount: computeTuningDiffs(nextState.values, nextState.savedValues, prev.state.liveValues).length,
        }
      : nextState,
    error: nextState.error,
  }));
  if (!keepMidGlide && pushLiveToIframe && nextState.available && Object.keys(nextState.liveValues).length > 0) {
    postBatchToBridges(gameId, nextState.liveValues);
  }
  return true;
}

export const gameTuningActions = {
  async load(gameId: string, options?: { force?: boolean; pushToIframe?: boolean }): Promise<GameTuningState | null> {
    if (!gameId) return null;
    const existing = sessions.get(gameId);
    if (!options?.force && existing?.state && !existing.loading) {
      if (options?.pushToIframe && existing.state.available) {
        postBatchToBridges(gameId, existing.state.liveValues);
      }
      return existing.state;
    }
    const inflight = inflightLoads.get(gameId);
    if (inflight && !options?.force) return inflight;

    const loadSeq = mutationSeq.get(gameId) ?? 0;
    const loadToken = claimToken(loadTokens, gameId);
    updateSession(gameId, prev => ({ ...prev, loading: true, error: undefined }));
    const task = fetchJson<GameTuningState>(`/motion-api/games/${encodeURIComponent(gameId)}/tuning`)
      .then(state => {
        if (!ownsToken(loadTokens, gameId, loadToken)) return null;
        applyServerState(gameId, state, options?.pushToIframe !== false, { expectedSeq: loadSeq });
        return sessions.get(gameId)?.state ?? state;
      })
      .catch(error => {
        if (ownsToken(loadTokens, gameId, loadToken)) {
          updateSession(gameId, prev => ({
            ...prev,
            error: error instanceof Error ? error.message : String(error),
          }));
        }
        return null;
      })
      .finally(() => {
        if (ownsToken(loadTokens, gameId, loadToken)) {
          updateSession(gameId, prev => (prev.loading ? { ...prev, loading: false } : prev));
        }
        if (inflightLoads.get(gameId) === task) inflightLoads.delete(gameId);
      });
    inflightLoads.set(gameId, task);
    return task;
  },

  registerBridge(gameId: string, handle: GameTuningBridgeHandle): () => void {
    let set = bridges.get(gameId);
    if (!set) {
      set = new Set();
      bridges.set(gameId, set);
    }
    set.add(handle);
    const current = sessions.get(gameId)?.state;
    if (current?.available && Object.keys(current.liveValues).length > 0) {
      try { handle.postBatch(current.liveValues); } catch { /* ignore */ }
    }
    return () => {
      set?.delete(handle);
      if (set && set.size === 0) bridges.delete(gameId);
    };
  },

  markBridgeReady(gameId: string, ready: boolean) {
    const session = updateSession(gameId, prev => (prev.bridgeReady === ready ? prev : { ...prev, bridgeReady: ready }));
    if (ready && session.state?.available && Object.keys(session.state.liveValues).length > 0) {
      postBatchToBridges(gameId, session.state.liveValues);
    }
  },

  setDrawerOpen(gameId: string, open: boolean) {
    updateSession(gameId, prev => (prev.drawerOpen === open ? prev : { ...prev, drawerOpen: open }));
  },

  toggleDrawer(gameId: string) {
    updateSession(gameId, prev => ({ ...prev, drawerOpen: !prev.drawerOpen }));
  },

  previewValue(gameId: string, id: string, value: GameTuningScalar) {
    cancelAnimation(gameId);
    nextSeq(gameId);
    postSetToBridges(gameId, id, value);
    updateSession(gameId, prev => {
      if (!prev.state?.available) return prev;
      const nextLive = { ...prev.state.liveValues, [id]: value };
      const diffs = computeTuningDiffs(prev.state.values, prev.state.savedValues, nextLive);
      return {
        ...prev,
        state: {
          ...prev.state,
          liveValues: nextLive,
          activePreset: null,
          dirtyCount: diffs.length,
          lastSource: 'user',
          updatedAt: Date.now(),
        },
      };
    });
  },

  async commitDraftValue(gameId: string, id: string, value: GameTuningScalar) {
    gameTuningActions.previewValue(gameId, id, value);
    if (sessions.get(gameId)?.state?.shelfRevision) return;
    const seq = mutationSeq.get(gameId) ?? 0;
    try {
      const nextState = await fetchJson<GameTuningState>(
        `/motion-api/games/${encodeURIComponent(gameId)}/tuning/draft`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ patch: { [id]: value }, source: 'user' }),
        },
      );
      applyServerState(gameId, nextState, false, { expectedSeq: seq });
    } catch (error) {
      if ((mutationSeq.get(gameId) ?? 0) !== seq) return;
      updateSession(gameId, prev => ({
        ...prev,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
  },

  animatePatch(
    gameId: string,
    patch: GameTuningPatch,
    options?: {
      fromValues?: Record<string, GameTuningScalar>;
      activePreset?: string | null;
      source?: GameTuningSource;
      persistDraft?: boolean;
      focusIds?: string[];
      note?: string;
    },
  ): number {
    const current = sessions.get(gameId)?.state;
    if (!current?.available) return 0;

    const paramById = new Map(current.values.map(item => [item.id, item]));
    const starts: Record<string, GameTuningScalar> = {};
    const targets: Record<string, GameTuningScalar> = {};
    const changedIds: string[] = [];

    for (const [k, rawTarget] of Object.entries(patch)) {
      const param = paramById.get(k);
      if (!param) continue;
      const startVal = options?.fromValues?.[k] ?? current.liveValues[k] ?? param.value;
      starts[k] = startVal;
      targets[k] = rawTarget;
      if (!valuesEqual(startVal, rawTarget)) changedIds.push(k);
    }

    cancelAnimation(gameId);
    const token = animTokens.get(gameId) ?? 1;
    const prevFlash = flashTimers.get(gameId);
    if (prevFlash) clearTimeout(prevFlash);

    const finish = () => {
      pendingAnimTargets.delete(gameId);
      postBatchToBridges(gameId, targets);
      updateSession(gameId, prev => {
        if (!prev.state?.available) return prev;
        const nextLive = { ...prev.state.liveValues, ...targets };
        const diffs = computeTuningDiffs(prev.state.values, prev.state.savedValues, nextLive);
        return {
          ...prev,
          flashIds: new Set(changedIds),
          animatedFrom: starts,
          state: {
            ...prev.state,
            liveValues: nextLive,
            activePreset: options?.activePreset !== undefined ? options.activePreset : prev.state.activePreset,
            dirtyCount: diffs.length,
            lastSource: options?.source ?? 'agent',
            ...(options?.focusIds?.length ? { focusIds: options.focusIds } : {}),
            ...(options?.note ? { note: options.note } : {}),
            updatedAt: Date.now(),
          },
        };
      });

      const timer = setTimeout(() => {
        if (animTokens.get(gameId) !== token) return;
        updateSession(gameId, prev => ({
          ...prev,
          flashIds: EMPTY_SET,
          animatedFrom: EMPTY_RECORD,
        }));
      }, 1200);
      flashTimers.set(gameId, timer);

      if (options?.persistDraft && !current.shelfRevision) {
        const seq = nextSeq(gameId);
        void fetchJson<GameTuningState>(
          `/motion-api/games/${encodeURIComponent(gameId)}/tuning/draft`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              patch: targets,
              activePreset: options.activePreset ?? null,
              source: options.source ?? 'user',
              ...(options.focusIds?.length ? { focusIds: options.focusIds } : {}),
              ...(options.note ? { note: options.note } : {}),
            }),
          },
        )
          .then(nextState => applyServerState(gameId, nextState, false, { expectedSeq: seq }))
          .catch(() => {});
      }
    };

    if (changedIds.length === 0 || prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
      finish();
      return token;
    }

    pendingAnimTargets.set(gameId, { ...targets });
    updateSession(gameId, prev => ({
      ...prev,
      flashIds: new Set(changedIds),
      animatedFrom: starts,
      state: prev.state?.available
        ? {
            ...prev.state,
            activePreset: options?.activePreset !== undefined ? options.activePreset : prev.state.activePreset,
          }
        : prev.state,
    }));

    const durationMs = 450;
    const t0 = performance.now();
    const step = (now: number) => {
      if (animTokens.get(gameId) !== token) return;
      const p = Math.min(1, (now - t0) / durationMs);
      const ease = 1 - Math.pow(1 - p, 3);
      const framePatch: Record<string, GameTuningScalar> = {};
      for (const id of changedIds) {
        const param = paramById.get(id)!;
        const from = starts[id];
        const to = targets[id];
        if (param.type === 'number' && typeof from === 'number' && typeof to === 'number') {
          const interp = from + (to - from) * ease;
          framePatch[id] = p >= 1 ? to : roundToStep(interp, param.min, param.max, deriveTuningStep(param));
        } else {
          framePatch[id] = p >= 0.5 ? to : from;
        }
      }
      postBatchToBridges(gameId, framePatch);
      updateSession(gameId, prev => {
        if (!prev.state?.available) return prev;
        const nextLive = { ...prev.state.liveValues, ...framePatch };
        const diffs = computeTuningDiffs(prev.state.values, prev.state.savedValues, nextLive);
        return {
          ...prev,
          state: {
            ...prev.state,
            liveValues: nextLive,
            dirtyCount: diffs.length,
          },
        };
      });
      if (p < 1) {
        animFrames.set(gameId, requestAnimationFrame(step));
      } else {
        animFrames.delete(gameId);
        finish();
      }
    };
    animFrames.set(gameId, requestAnimationFrame(step));
    return token;
  },

  applyPreset(gameId: string, presetId: string, fallbackPresets?: readonly GameTuningPreset[]) {
    const current = sessions.get(gameId)?.state;
    const preset = current?.presets.find(item => item.id === presetId)
      ?? fallbackPresets?.find(item => item.id === presetId);
    if (!preset) return;
    const seq = nextSeq(gameId);
    const animToken = gameTuningActions.animatePatch(gameId, preset.values, {
      activePreset: preset.id,
      source: 'preset',
      persistDraft: false,
    });
    if (current?.shelfRevision) return;
    void fetchJson<GameTuningState>(
      `/motion-api/games/${encodeURIComponent(gameId)}/tuning/draft`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patch: preset.values,
          activePreset: preset.id,
          source: 'preset',
        }),
      },
    )
      .then(nextState => applyServerState(gameId, nextState, false, { expectedSeq: seq, keepAnimationToken: animToken }))
      .catch(error => {
        if ((mutationSeq.get(gameId) ?? 0) !== seq) return;
        updateSession(gameId, prev => ({
          ...prev,
          error: error instanceof Error ? error.message : String(error),
        }));
      });
  },

  async reset(gameId: string): Promise<{ ok: boolean; state?: GameTuningState; error?: string }> {
    const current = sessions.get(gameId)?.state;
    const prevLive = current?.available ? { ...current.liveValues } : undefined;
    cancelAnimation(gameId);
    const seq = nextSeq(gameId);
    try {
      const nextState = await fetchJson<GameTuningState>(
        `/motion-api/games/${encodeURIComponent(gameId)}/tuning/reset`,
        { method: 'POST' },
      );
      if ((mutationSeq.get(gameId) ?? 0) !== seq) {
        return { ok: true, state: nextState };
      }
      applyServerState(gameId, nextState, false, { expectedSeq: seq });
      if (nextState.available) {
        gameTuningActions.animatePatch(gameId, nextState.savedValues, {
          fromValues: prevLive,
          activePreset: null,
          source: 'saved',
          persistDraft: false,
        });
      }
      return { ok: true, state: nextState };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if ((mutationSeq.get(gameId) ?? 0) === seq) {
        updateSession(gameId, prev => ({ ...prev, error: message }));
      }
      return { ok: false, error: message };
    }
  },

  async commit(gameId: string): Promise<{ ok: boolean; state?: GameTuningState; error?: string }> {
    const current = sessions.get(gameId)?.state;
    const pendingTargets = pendingAnimTargets.get(gameId);
    // Send only the parameters this client actually changed. The gateway merges the patch over a
    // freshly read tuning.json, so resending untouched keys would revert out-of-band Agent or
    // other-tab edits that landed after this preview loaded. In-flight glide targets count as the
    // user's intent, so a Save mid-animation commits the final target instead of the last frame.
    let effectivePatch: GameTuningPatch | undefined;
    if (current?.available) {
      const effectiveLive = { ...current.liveValues, ...(pendingTargets ?? {}) };
      effectivePatch = {};
      for (const diff of computeTuningDiffs(current.values, current.savedValues, effectiveLive)) {
        effectivePatch[diff.id] = diff.to;
      }
    }
    cancelAnimation(gameId);
    const seq = nextSeq(gameId);
    const saveToken = claimToken(saveTokens, gameId);
    updateSession(gameId, prev => ({ ...prev, saving: true, error: undefined }));
    try {
      const nextState = await fetchJson<GameTuningState>(
        `/motion-api/games/${encodeURIComponent(gameId)}/tuning/commit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...(effectivePatch ? { patch: effectivePatch } : {}), expectedRevision: current?.shelfRevision }),
        },
      );
      // A value or preset changed while this commit was in flight: keep the newer local draft and
      // clear `saving` in `finally` instead of applying a snapshot that would discard it.
      const applied = applyServerState(gameId, nextState, true, { expectedSeq: seq });
      return { ok: true, state: applied ? nextState : (sessions.get(gameId)?.state ?? nextState) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (ownsToken(saveTokens, gameId, saveToken)) {
        updateSession(gameId, prev => ({ ...prev, error: message }));
      }
      return { ok: false, error: message };
    } finally {
      // Only the newest commit owns `saving`; an older overlapping commit must not re-enable Save early.
      if (ownsToken(saveTokens, gameId, saveToken)) {
        updateSession(gameId, prev => (prev.saving ? { ...prev, saving: false } : prev));
      }
    }
  },

  async syncFromAgentCard(card: SuperAgentTuningCard, options?: { isLatest?: boolean }) {
    if (options?.isLatest === false) return;
    if (syncedAgentCards.has(card.id)) return;
    syncedAgentCards.add(card.id);
    const loaded = await gameTuningActions.load(card.gameId, { force: true, pushToIframe: false });
    if (!loaded?.available) return;

    const isRecent = Date.now() - card.appliedAt < RECENT_CARD_ANIMATION_WINDOW_MS;
    if (loaded.shelfRevision && card.shelfRevision === loaded.shelfRevision && isRecent && card.targetValues &&
        (card.action === 'apply_draft' || card.action === 'propose_presets')) {
      gameTuningActions.animatePatch(card.gameId, card.targetValues, {
        fromValues: card.previousValues,
        activePreset: card.activePreset ?? null,
        source: 'agent',
        focusIds: card.focusIds,
        note: card.note,
      });
      return;
    }
    const revisionMatches = card.revision === undefined || loaded.revision === card.revision;
    const targetEntries = card.targetValues ? Object.entries(card.targetValues) : [];
    const targetsMatchServer = targetEntries.length > 0
      && targetEntries.every(([k, v]) => Object.hasOwn(loaded.liveValues, k) && valuesEqual(loaded.liveValues[k], v));

    if (isRecent && revisionMatches && targetsMatchServer) {
      const liveSubset: GameTuningPatch = {};
      for (const [k] of targetEntries) {
        liveSubset[k] = loaded.liveValues[k];
      }
      gameTuningActions.animatePatch(card.gameId, liveSubset, {
        fromValues: card.previousValues,
        activePreset: loaded.activePreset,
        source: loaded.lastSource,
        focusIds: card.focusIds,
        note: card.note,
        persistDraft: false,
      });
    } else {
      postBatchToBridges(card.gameId, loaded.liveValues);
    }
  },

  /** Test-only helper to clear in-memory sessions cleanly between isolated unit tests. */
  _resetForTest: clearTuningSessions,
};

function clearTuningSessions() {
  for (const raf of animFrames.values()) {
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
  }
  for (const timer of flashTimers.values()) clearTimeout(timer);
  animFrames.clear();
  pendingAnimTargets.clear();
  flashTimers.clear();
  animTokens.clear();
  mutationSeq.clear();
  syncedAgentCards.clear();
  inflightLoads.clear();
  loadTokens.clear();
  saveTokens.clear();
  sessions.clear();
  bridges.clear();
  emit();
}

export function gameTuningSession(gameId: string | null | undefined): GameTuningSession | null {
  return gameId ? (sessions.get(gameId) ?? null) : null;
}

export function useGameTuningSession(gameId: string | null | undefined): GameTuningSession | null {
  return useSyncExternalStore(
    subscribe,
    () => gameTuningSession(gameId),
    () => null,
  );
}
