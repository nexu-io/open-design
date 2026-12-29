import type { StoreApi } from 'zustand';
import type { AppState } from './useAppStore';
import { getTranslations } from '../i18n';

export function confirmAmbiguousSave(locale: AppState['locale']) {
  return window.confirm(getTranslations(locale).canvasDraft.ambiguous);
}

export function confirmCanvasDiscard(store: StoreApi<AppState>) {
  const state = store.getState();
  return state.requestConfirmation(getTranslations(state.locale).canvasDraft.confirmDiscard);
}

export function discardCanvas(
  store: StoreApi<AppState>,
  discardedKeys: string[],
  canvasKey: (projectId: string, canvasId: string) => string,
  refreshRemoteCanvas: (projectId: string, canvasId: string, discard: boolean) => void,
) {
  const state = store.getState();

  // Closing another project tab can reactivate this one directly from cache.
  // Clear the undo history immediately, but evict the active snapshot only on departure.
  const { activeProjectId, activeCanvasId } = state;
  const canvases = { ...state.canvases };
  const historyPast = { ...state.historyPast };
  const historyFuture = { ...state.historyFuture };
  for (const key of discardedKeys) {
    if (activeProjectId && activeCanvasId && key === canvasKey(activeProjectId, activeCanvasId)) {
      // Creating/linking the next workspace can fail. Keep the editor mounted
      // until a reload replaces this snapshot or navigation actually commits.
      const discarded = canvases[key];
      const unsubscribe = store.subscribe(next => {
        if (next.canvases[key] !== discarded) {
          unsubscribe();
        } else if (next.route !== 'workspace' || next.activeProjectId !== activeProjectId || next.activeCanvasId !== activeCanvasId) {
          unsubscribe();
          const remaining = { ...next.canvases };
          delete remaining[key];
          store.setState({ canvases: remaining });
        }
      });
      queueMicrotask(() => refreshRemoteCanvas(activeProjectId, activeCanvasId, true));
    } else {
      delete canvases[key];
    }
    delete historyPast[key];
    delete historyFuture[key];
  }
  store.setState({ canvases, historyPast, historyFuture, canUndo: false, canRedo: false });
}
