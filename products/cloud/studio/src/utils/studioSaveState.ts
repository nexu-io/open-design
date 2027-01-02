import {
  isPersistedStudioSaveFailure,
  wasDiscardedStudioEdit,
} from './studioSaveDiagnostics';
import {
  markEditorSaveFailureReported,
  reportEditorSaveFailed,
  wasEditorSaveFailureReported,
  type EditorSaveMode,
} from '../motion/editorStability';

// Scoped per serialized (projectId, path) mutation so callers such as the code editor
// preserve their save_mode ('autosave') through shared file writers without racing peers.
const fileSaveModes = new Map<string, EditorSaveMode[]>();

export async function runWithStudioFileSaveMode<T>(
  projectId: string,
  path: string,
  saveMode: EditorSaveMode,
  run: () => Promise<T>,
): Promise<T> {
  const key = JSON.stringify([projectId, path]);
  const stack = fileSaveModes.get(key) ?? [];
  stack.push(saveMode);
  fileSaveModes.set(key, stack);
  try {
    return await run();
  } finally {
    const idx = stack.lastIndexOf(saveMode);
    if (idx >= 0) stack.splice(idx, 1);
    if (stack.length === 0) fileSaveModes.delete(key);
  }
}

/** Confirmed file writes and native history, scoped to each open project. No polling or source copies. */
export interface StudioSaveSnapshot {
  pending: number;
  savedAt: number | null;
  failed: boolean;
}
const EMPTY: StudioSaveSnapshot = { pending: 0, savedAt: null, failed: false };
const projects = new Map<string, { snapshot: StudioSaveSnapshot; failures: Set<string> }>();
// A retained preview can outlive edits to other files in the same project.
const writingFiles = new Map<string, number>();
export function hasStudioFileSave(projectId: string, path: string) {
  return writingFiles.has(JSON.stringify([projectId, path]));
}
const listeners = new Set<() => void>();
export const subscribeStudioSaves = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const getStudioSaveSnapshot = (projectId: string | null) => projects.get(projectId ?? '')?.snapshot ?? EMPTY;
// Persist only a resume pointer. The workspace catalog supplies the title and
// determines whether the project still exists and is available to this user.
const LAST_SAVE_KEY = 'openmotion.last-studio-save.v1';
type LastSave = { projectId: string; savedAt: number };
let memorySave: LastSave | undefined;
function readLastSave(): LastSave | undefined {
  try {
    const value: LastSave | null = JSON.parse(localStorage.getItem(LAST_SAVE_KEY) ?? 'null');
    if (typeof value?.projectId === 'string' && Number.isFinite(value.savedAt) && value.savedAt >= (memorySave?.savedAt ?? 0)) {
      return value;
    }
  } catch { /* Storage may be unavailable. */ }
  return memorySave;
}
export function getLastSavedStudioProjectId() {
  return readLastSave()?.projectId ?? null;
}

function update(projectId: string, change: (state: { snapshot: StudioSaveSnapshot; failures: Set<string> }) => void) {
  const state = projects.get(projectId) ?? { snapshot: EMPTY, failures: new Set<string>() };
  const before = state.snapshot;
  change(state);
  projects.set(projectId, state);
  const { savedAt } = state.snapshot;
  if (savedAt && savedAt !== before.savedAt && savedAt >= (readLastSave()?.savedAt ?? 0)) {
    memorySave = { projectId, savedAt };
    try { localStorage.setItem(LAST_SAVE_KEY, JSON.stringify(memorySave)); } catch { /* Keep the in-memory pointer. */ }
  }
  if (before !== state.snapshot) for (const listener of listeners) listener();
}
export function observeStudioSavedAt(projectId: string, savedAt: number) {
  if (!Number.isFinite(savedAt) || savedAt <= 0) return;
  update(projectId, state => {
    if (savedAt > (state.snapshot.savedAt ?? 0)) state.snapshot = { ...state.snapshot, savedAt };
  });
}
export function clearStudioSaveFailures(projectId: string) {
  update(projectId, state => {
    state.failures.clear();
    if (state.snapshot.failed) state.snapshot = { ...state.snapshot, failed: false };
  });
}
// A rejected transform has no bytes to save. Return its original error to the panel.
export class RejectedStudioTransform extends Error {}

// Cover queued work and source reads. Only the file writer can confirm a save:
// a successful preparation can also be a no-op.
export async function trackStudioProjectMutation<T>(projectId: string, path: string, run: () => Promise<T>): Promise<T> {
  update(projectId, state => { state.snapshot = { ...state.snapshot, pending: state.snapshot.pending + 1 }; });
  let failed = false;
  try {
    return await run();
  } catch (error) {
    if (error instanceof RejectedStudioTransform) throw error.cause;
    failed = !wasDiscardedStudioEdit(error);
    throw error;
  } finally {
    update(projectId, state => {
      if (failed) state.failures.add(path);
      state.snapshot = { ...state.snapshot, pending: state.snapshot.pending - 1, failed: state.failures.size > 0 };
    });
  }
}

export async function trackStudioProjectSave<T>(
  projectId: string,
  path: string,
  save: () => Promise<T>,
  saveMode?: EditorSaveMode,
): Promise<T> {
  const key = JSON.stringify([projectId, path]);
  const resolvedSaveMode = saveMode ?? fileSaveModes.get(key)?.at(-1) ?? 'commit';
  writingFiles.set(key, (writingFiles.get(key) ?? 0) + 1);
  update(projectId, state => { state.snapshot = { ...state.snapshot, pending: state.snapshot.pending + 1 }; });
  try {
    const result = await save();
    update(projectId, state => {
      state.failures.delete(path);
      state.snapshot = { pending: state.snapshot.pending - 1, savedAt: Date.now(), failed: state.failures.size > 0 };
    });
    return result;
  } catch (error) {
    update(projectId, state => {
      // Only failures with an outstanding edit belong in the persistent badge.
      if (!wasDiscardedStudioEdit(error)) state.failures.add(path);
      state.snapshot = { ...state.snapshot, pending: state.snapshot.pending - 1, failed: state.failures.size > 0 };
    });
    if (isPersistedStudioSaveFailure(error) && !wasEditorSaveFailureReported(error)) {
      markEditorSaveFailureReported(error);
      reportEditorSaveFailed({
        studio: 'motion',
        saveMode: resolvedSaveMode,
        error,
        unsavedChangesLost: false,
      });
    }
    throw error;
  } finally {
    const count = writingFiles.get(key)! - 1;
    if (count) writingFiles.set(key, count);
    else writingFiles.delete(key);
  }
}
