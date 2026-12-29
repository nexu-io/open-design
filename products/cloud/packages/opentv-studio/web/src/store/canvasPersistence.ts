import { cloudSignal, isCloud } from '../api/cloud';
import type { StoreApi } from 'zustand';
import type { CanvasDocument } from '@shared/types';
import { api } from '../api/client';
import type { AppState } from './useAppStore';
import { captureDraft, draftMatches, draftScope, draftWriter, recoverDraft, type DraftKey } from './canvasDrafts';
import { canvasBase, originals, rememberCanvasBase } from './canvasBase';

declare const __OPENTV_MOUNTED__: boolean;
const mounted = typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__;

interface Context {
  get: StoreApi<AppState>['getState'];
  set: StoreApi<AppState>['setState'];
  signal: AbortSignal;
  canvasSaves: AppState['canvasSaves'];
  clientSaveId: string;
  deletingCanvases: Set<string>;
  acknowledged: WeakMap<CanvasDocument, CanvasDocument>;
  hosted: boolean;
  canvasKey: (projectId: string, canvasId: string) => string;
}

// Autosave and the run's explicit flush can both finish during lazy
// validation. Only follow our own PUT responses, never edits or SSE updates.
export function matchesSavedCanvas(
  acknowledged: Context['acknowledged'], doc: CanvasDocument, current?: CanvasDocument,
) {
  if (!current) return false;
  while (doc !== current) {
    const saved = acknowledged.get(doc);
    if (!saved || saved === doc) return false;
    doc = saved;
  }
  return true;
}

export function canvasPersistence({
  get, set, signal, canvasSaves, clientSaveId, deletingCanvases, acknowledged, hosted, canvasKey,
}: Context): Pick<AppState, 'saveCanvas' | 'saveActiveCanvas' | 'restoreCanvasDraft'> {
  const { hasUnsavedChanges } = canvasSaves;
  const queued = new Map<string, CanvasDocument>();
  const slots = new WeakMap<CanvasDocument, DraftKey>();
  // A PUT may already be on disk even if its response never arrives. Until
  // the ACK, a subsequent edit cannot safely be diffed against the old base.
  // Omit it so a revision change requires the explicit replacement prompt.
  const unacknowledged = new Map<string, CanvasDocument[]>();
  let warned = false;
  function warnDraft() {
    if (warned || signal.aborted) return;
    warned = true;
    void import('../i18n').then(({ getTranslations }) => {
      if (!signal.aborted) get().pushToast(getTranslations(get().locale).canvasDraft.unavailable, 'error');
    }).catch(() => {
      if (!signal.aborted) console.warn('Canvas draft warning unavailable');
    });
  }

  function persist(doc: CanvasDocument, slot: DraftKey) {
    slots.set(doc, slot);
    const state = get();
    const key = canvasKey(doc.projectId, doc.id);
    return captureDraft(slot, {
      canvas: doc, base: unacknowledged.has(key) ? undefined : canvasBase(doc),
      past: state.historyPast[key] ?? [], future: state.historyFuture[key] ?? [],
    }, warnDraft);
  }

  function rebase(current: CanvasDocument, next: CanvasDocument) {
    queued.set(canvasKey(current.projectId, current.id), next);
    // An ACK can make an apparent no-op (e.g. add then undo) a real edit.
    // Advance its durable base too, keeping the enqueue-time account.
    if (mounted) return;
    const slot = slots.get(current);
    if (slot) persist(next, slot);
  }

  function acknowledge(key: string, sent: CanvasDocument, saved: CanvasDocument) {
    if (get().canvases[key] !== sent) return false;
    originals.set(saved, saved);
    // A rebase can replace the queued snapshot without replacing its write closure.
    acknowledged.set(sent, saved);
    set(state => ({ canvases: { ...state.canvases, [key]: saved } }));
    return true;
  }

  return {
    restoreCanvasDraft: (draftKey, draft, expected) => {
      if (mounted) return false;
      const state = get();
      const key = canvasKey(expected.projectId, expected.id);
      const scope = draftScope(state.accountStatus);
      const root = state.getActiveProject()?.rootDir;
      if (signal.aborted || hosted || state.getActiveCanvas() !== expected || hasUnsavedChanges(key) ||
          deletingCanvases.has(key) || !draftMatches(draftKey, scope, root, expected) ||
          !draftMatches(draftKey, scope, root, draft.canvas)) return false;
      const { canvas, past, future } = recoverDraft(draft, expected);
      rememberCanvasBase(expected, canvas);
      set({
        canvases: { ...state.canvases, [key]: canvas },
        historyPast: { ...state.historyPast, [key]: past },
        historyFuture: { ...state.historyFuture, [key]: future },
        canUndo: past.length > 0, canRedo: future.length > 0,
        selectedNodeIds: [], selectedNodeId: null, selectedEdgeIds: [],
      });
      void get().saveActiveCanvas();
      return true;
    },

    saveActiveCanvas: async (immediate = false) => {
      const { activeProjectId, activeCanvasId } = get();
      if (activeProjectId && activeCanvasId) await get().saveCanvas(activeProjectId, activeCanvasId, immediate);
    },

    saveCanvas: async (activeProjectId, activeCanvasId, immediate = false) => {
      const key = canvasKey(activeProjectId, activeCanvasId);
      const doc = get().canvases[key];
      if (signal.aborted || !doc || deletingCanvases.has(key)) return;
      // A run can flush the exact immutable snapshot already being autosaved.
      // Re-enqueuing it would try to write the old revision after its own ACK.
      if (immediate && queued.get(key) === doc) {
        await canvasSaves.flush(key, { resetFailures: true });
        return;
      }
      const { accountStatus, bootstrapped, startupDraftScope } = get();
      const scope = !mounted && !hosted && (accountStatus || bootstrapped ? draftScope(accountStatus) : startupDraftScope);
      const root = scope && get().projects.find(project => project.id === activeProjectId)?.rootDir;
      let retireDraft: ReturnType<typeof persist>;
      if (!mounted && !hosted && !isCloud()) {
        try {
          if (scope && root && doc.projectId === activeProjectId && doc.id === activeCanvasId) {
            retireDraft = persist(doc, [scope, root, activeProjectId, activeCanvasId, draftWriter()]);
          } else warnDraft();
        } catch {
          // Insecure contexts may lack crypto.randomUUID. The ordinary save
          // and leave guard must work independently of local backup support.
          warnDraft();
        }
      }
      const workspace = cloudSignal();
      queued.set(key, doc);
      canvasSaves.enqueue(key, async () => {
        // Start the PUT synchronously so a subsequent edit cannot retarget
        // this flush. Only response handling waits for the mounted chunk.
        // A non-persistent UI update (such as upload progress) may have
        // replaced the visible snapshot. Send only the queued edit. If the
        // document itself was replaced, retain the pending edit and draft.
        const sent = queued.get(key)!;
        const current = get().canvases[key];
        if (current !== sent) {
          const base = canvasBase(sent);
          // A fresh copy of an already committed snapshot needs no retry.
          const snapshot = JSON.stringify(sent);
          if (JSON.stringify(base) === snapshot && JSON.stringify(current) === snapshot &&
              !unacknowledged.get(key)?.some(edit => edit !== sent)) return;
          if (!base || canvasBase(current) !== base) throw new Error();
        }
        const attempts = unacknowledged.get(key) ?? [];
        unacknowledged.set(key, attempts);
        let response;
        if (attempts.length < 5) {
          try {
            const saved = await api.saveCanvas(activeProjectId, sent, clientSaveId);
            if (acknowledge(key, sent, saved)) return;
            response = { saved };
          } catch (error) {
            response = { error };
          }
        }
        workspace?.throwIfAborted();
        const { finishCanvasWrite } = await import('./writeCanvas');
        workspace?.throwIfAborted();
        await finishCanvasWrite({
          activeProjectId, get, set, key, clientSaveId, unacknowledged, rebase, originals, queued, acknowledge,
        }, sent, response);
      }, retireDraft, () => {
        queued.delete(key);
        unacknowledged.delete(key);
      });
      if (immediate) await canvasSaves.flush(key);
    },
  };
}
