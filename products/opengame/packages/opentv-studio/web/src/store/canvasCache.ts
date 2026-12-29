import type { StoreApi } from 'zustand';
import type { AppState } from './useAppStore';

const inactiveLimit = 8;

export function withoutCanvases(state: AppState, keys: string[], mediaHealthSeq: Map<string, number>) {
  const canvases = { ...state.canvases };
  const historyPast = { ...state.historyPast };
  const historyFuture = { ...state.historyFuture };
  const canvasMediaHealth = { ...state.canvasMediaHealth };
  for (const key of keys) {
    delete canvases[key];
    delete historyPast[key];
    delete historyFuture[key];
    delete canvasMediaHealth[key];
    mediaHealthSeq.delete(key);
  }
  return { canvases, historyPast, historyFuture, canvasMediaHealth };
}

// Track visits, not background SSE writes. Unvisited siblings returned by
// getProject are cheaper to drop than canvases the user has actually edited.
export function watchCanvasCache(store: StoreApi<AppState>, mediaHealthSeq: Map<string, number>, signal: AbortSignal) {
  const visits = new Map<string, number>();
  let sequence = 0;
  const closed = new Set<string>();
  const saves = store.getState().canvasSaves;

  function prune(previous?: AppState) {
    const state = store.getState();
    const active = state.getActiveCanvas();
    const open = new Set(state.openProjectIds);
    const removed = previous && previous.openProjectIds !== state.openProjectIds
      ? new Set(previous.openProjectIds.filter(id => !open.has(id))) : undefined;
    for (const key of visits.keys()) if (!state.canvases[key]) visits.delete(key);
    for (const key of closed) if (!state.canvases[key]) closed.delete(key);
    const cold: string[] = [];
    const evict: string[] = [];
    for (const [key, doc] of Object.entries(state.canvases)) {
      if (removed?.has(doc.projectId)) closed.add(key);
      const isOpen = open.has(doc.projectId);
      if (isOpen) closed.delete(key);
      if (doc === active) {
        visits.set(key, ++sequence);
        continue;
      }
      if (!doc.revision || saves.hasUnsavedChanges(key)) continue;
      // Reloading a saved document cannot restore the open tab's undo or redo stack.
      if (isOpen && (state.historyPast[key]?.length || state.historyFuture[key]?.length)) continue;
      if (closed.has(key)) evict.push(key);
      else cold.push(key);
    }
    if (cold.length > inactiveLimit) {
      cold.sort((a, b) => (visits.get(a) ?? 0) - (visits.get(b) ?? 0));
      evict.push(...cold.slice(0, -inactiveLimit));
    }
    if (evict.length) store.setState(withoutCanvases(state, evict, mediaHealthSeq));
  }

  const stop = store.subscribe((state, previous) => {
    if (state.canvases !== previous.canvases || state.openProjectIds !== previous.openProjectIds ||
        state.activeProjectId !== previous.activeProjectId || state.activeCanvasId !== previous.activeCanvasId) prune(previous);
  });
  const stopSaves = saves.subscribe(() => prune());
  signal.addEventListener('abort', () => { stop(); stopSaves(); }, { once: true });
}
