/**
 * Coordinates workspace-switch draft protection across studios (OPEND-8266 review #03):
 * - Active switches prompt before discarding unsent composer text/attachments or unsaved edits.
 * - Unconfirmed / revoked switches stash non-empty unsent text so the user can still copy it.
 *
 * Kept free of raw browser storage APIs so standalone bundles (e.g. `@opendesignai/game`)
 * satisfy strict host-storage boundary checks while still allowing the host shell to plug in
 * session persistence via `configureWorkspaceSwitchDraftStorage`.
 */

export interface WorkspaceDirtyDraftSummary {
  readonly label?: string;
  readonly text?: string;
  readonly attachmentCount?: number;
}

export interface RecoveredWorkspaceDraft {
  readonly text: string;
  readonly attachmentCount: number;
  readonly savedAt: number;
  readonly sourceOwner: string;
}

export interface WorkspaceSwitchDraftStorage {
  read(key: string): string | null;
  write(key: string, value: string | null): void;
}

type DirtyDraftChecker = () => WorkspaceDirtyDraftSummary | null;

const dirtyCheckers = new Map<string, DirtyDraftChecker>();
const RECOVERED_DRAFT_STORAGE_KEY = 'om:workspace-switch-recovered-draft:v1';
let recoveredDraftMemory: RecoveredWorkspaceDraft | null = null;
let persistenceAdapter: WorkspaceSwitchDraftStorage | null = null;
const recoveredDraftListeners = new Set<() => void>();

export function configureWorkspaceSwitchDraftStorage(
  adapter: WorkspaceSwitchDraftStorage | null,
): void {
  persistenceAdapter = adapter;
}

export function registerWorkspaceSwitchDirtyCheck(
  id: string,
  checker: DirtyDraftChecker,
): () => void {
  dirtyCheckers.set(id, checker);
  return () => {
    if (dirtyCheckers.get(id) === checker) {
      dirtyCheckers.delete(id);
    }
  };
}

export function collectDirtyWorkspaceDrafts(): WorkspaceDirtyDraftSummary[] {
  const dirty: WorkspaceDirtyDraftSummary[] = [];
  for (const check of dirtyCheckers.values()) {
    try {
      const summary = check();
      if (summary) dirty.push(summary);
    } catch {
      // Never block workspace switching because of a broken guard callback.
    }
  }
  return dirty;
}

export function confirmWorkspaceSwitchIfDirty(isZh: boolean): boolean {
  const dirty = collectDirtyWorkspaceDrafts();
  if (dirty.length === 0) return true;
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') {
    return true;
  }
  const message = isZh
    ? '当前页面有未发送的草稿/附件或未保存修改，切换工作空间后将清空当前编辑区内容。确认继续切换吗？'
    : 'You have unsent drafts, attachments, or unsaved edits in the current workspace. Switching workspaces will clear the current editor. Continue?';
  return window.confirm(message);
}

export function stashRecoveredWorkspaceDraft(draft: Omit<RecoveredWorkspaceDraft, 'savedAt'>): void {
  const trimmed = draft.text.trim();
  if (!trimmed && draft.attachmentCount <= 0) return;
  const entry: RecoveredWorkspaceDraft = {
    text: draft.text,
    attachmentCount: Math.max(0, draft.attachmentCount),
    sourceOwner: draft.sourceOwner,
    savedAt: Date.now(),
  };
  recoveredDraftMemory = entry;
  try {
    persistenceAdapter?.write(RECOVERED_DRAFT_STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // Best-effort persistence for copyable recovery.
  }
  for (const listener of recoveredDraftListeners) listener();
}

export function readRecoveredWorkspaceDraft(): RecoveredWorkspaceDraft | null {
  if (recoveredDraftMemory) return recoveredDraftMemory;
  try {
    const raw = persistenceAdapter?.read(RECOVERED_DRAFT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<RecoveredWorkspaceDraft>;
      if (typeof parsed.text === 'string' && typeof parsed.savedAt === 'number') {
        recoveredDraftMemory = {
          text: parsed.text,
          attachmentCount: typeof parsed.attachmentCount === 'number' ? parsed.attachmentCount : 0,
          sourceOwner: typeof parsed.sourceOwner === 'string' ? parsed.sourceOwner : '',
          savedAt: parsed.savedAt,
        };
        return recoveredDraftMemory;
      }
    }
  } catch {
    // Ignore storage read errors.
  }
  return null;
}

export function clearRecoveredWorkspaceDraft(): void {
  recoveredDraftMemory = null;
  try {
    persistenceAdapter?.write(RECOVERED_DRAFT_STORAGE_KEY, null);
  } catch {
    // Ignore storage removal errors.
  }
  for (const listener of recoveredDraftListeners) listener();
}

export function subscribeRecoveredWorkspaceDraft(listener: () => void): () => void {
  recoveredDraftListeners.add(listener);
  return () => {
    recoveredDraftListeners.delete(listener);
  };
}
