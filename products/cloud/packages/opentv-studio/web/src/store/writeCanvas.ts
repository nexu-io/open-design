import type { StoreApi } from 'zustand';
import type { CanvasDocument } from '@shared/types';
import type { AppState } from './useAppStore';
import { cloudSignal } from '../api/cloud';
import { SavePaused } from './canvasSaves';
import { api, ApiError } from '../api/client';

interface WriteContext {
  activeProjectId: string;
  get: StoreApi<AppState>['getState'];
  set: StoreApi<AppState>['setState'];
  key: string;
  clientSaveId: string;
  queued: Map<string, CanvasDocument>;
  originals: WeakMap<CanvasDocument, CanvasDocument>;
  unacknowledged: Map<string, CanvasDocument[]>;
  acknowledge: (key: string, sent: CanvasDocument, saved: CanvasDocument) => boolean;
  rebase: (current: CanvasDocument, next: CanvasDocument) => void;
}

export async function finishCanvasWrite({
  activeProjectId, get, set, key, clientSaveId, unacknowledged, rebase, originals, queued, acknowledge,
}: WriteContext, sent: CanvasDocument, response?: { saved: CanvasDocument } | { error: unknown }) {
  function recordFailure(error: unknown) {
    const attempts = unacknowledged.get(key)!;
    // A client error rejected this attempt. A transport failure may hide a commit.
    if (error instanceof ApiError && error.status < 500) {
      if (!attempts.length) unacknowledged.delete(key);
    } else if (sent.revision && attempts.at(-1) !== sent) {
      attempts.push(sent);
    }
  }
  const workspace = cloudSignal();
  let saved: CanvasDocument;
  if (response && 'saved' in response) {
    saved = response.saved;
  } else {
    if (response) {
      const { error } = response;
      recordFailure(error);
      if (!(error instanceof ApiError) || error.status !== 409 || !sent.revision) throw error;
    }
    if (workspace) {
      // canvas-core loads at startup. Keep the dictionaries in the lazy conflict path.
      const { getTranslations } = await import('../i18n');
      workspace.throwIfAborted();
      const state = get();
      if (!await state.requestConfirmation(getTranslations(state.locale).cloud.conflict)) throw new SavePaused();
      workspace.throwIfAborted();
    }
    // Read disk before another PUT would evict evidence of a lost ACK.
    const { rebaseConflict } = await import('./reconcileCanvas');
    const { confirmAmbiguousSave } = await import('./discardCanvas');
    workspace?.throwIfAborted();
    const merged = await rebaseConflict({ get, set, key, unacknowledged, rebase, originals, queued }, sent, confirmAmbiguousSave, api.getCanvas);
    if (!merged) return;
    workspace?.throwIfAborted();
    sent = merged;
    unacknowledged.set(key, []);
    try {
      saved = await api.saveCanvas(activeProjectId, sent, clientSaveId);
    } catch (error) {
      recordFailure(error);
      throw error;
    }
  }
  if (!acknowledge(key, sent, saved) && saved !== sent) {
    const { rebasePending } = await import('./reconcileCanvas');
    rebasePending({ get, set, key, unacknowledged, rebase, originals, queued }, saved, sent);
  }
}
