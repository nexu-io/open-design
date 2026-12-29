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
  readonly ownerUserId?: string;
}

/**
 * Extract the verified user ID from a private scope string, supporting both
 * `userId:workspaceId` and host JSON 2-tuples such as `["user:1","ws:1"]`.
 */
export function extractPrivateScopeUserId(scope: string | null | undefined): string | null {
  const trimmed = scope?.trim() ?? '';
  if (!trimmed) return null;
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed) && parsed.length >= 1 && typeof parsed[0] === 'string') {
        return parsed[0].trim() || null;
      }
    } catch {
      // fail-open: malformed JSON scope fails closed to no verified user ID.
    }
    return null;
  }
  const sep = trimmed.indexOf(':');
  const userId = (sep >= 0 ? trimmed.slice(0, sep) : trimmed).trim();
  return userId || null;
}

/**
 * Extract the verified account user ID from a structured draft owner key such as
 * `local` or `cloud:<userId>|<workspaceId>`. Opaque epoch-only keys (e.g. `cloud:0`)
 * return `null` so unverified or cross-account drafts fail closed.
 */
export function extractDraftOwnerUserId(sourceOwner: string | null | undefined): string | null {
  const trimmed = sourceOwner?.trim() ?? '';
  if (!trimmed) return null;
  if (trimmed === 'local') return 'local';
  const match = /^cloud:([^:|]+)[|:](.+)$/.exec(trimmed);
  return match?.[1]?.trim() || null;
}

export function isRecoveredWorkspaceDraftOwnedBy(
  draft: RecoveredWorkspaceDraft | null | undefined,
  currentUserId: string | null | undefined,
): boolean {
  if (!draft) return false;
  const current = currentUserId?.trim() ?? '';
  if (!current) return false;
  const draftUser = draft.ownerUserId?.trim() || extractDraftOwnerUserId(draft.sourceOwner) || '';
  return Boolean(draftUser && draftUser === current);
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
  const resolvedOwnerUserId = draft.ownerUserId?.trim() || extractDraftOwnerUserId(draft.sourceOwner) || undefined;
  const entry: RecoveredWorkspaceDraft = {
    text: draft.text,
    attachmentCount: Math.max(0, draft.attachmentCount),
    sourceOwner: draft.sourceOwner,
    ...(resolvedOwnerUserId ? { ownerUserId: resolvedOwnerUserId } : {}),
    savedAt: Date.now(),
  };
  recoveredDraftMemory = entry;
  try {
    persistenceAdapter?.write(RECOVERED_DRAFT_STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // fail-open: best-effort session persistence for copyable workspace-switch recovery.
  }
  for (const listener of recoveredDraftListeners) listener();
}

export function readRecoveredWorkspaceDraft(options?: {
  currentUserId?: string | null;
}): RecoveredWorkspaceDraft | null {
  let entry = recoveredDraftMemory;
  if (!entry) {
    try {
      const raw = persistenceAdapter?.read(RECOVERED_DRAFT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<RecoveredWorkspaceDraft>;
        if (typeof parsed.text === 'string' && typeof parsed.savedAt === 'number') {
          const ownerUserId = typeof parsed.ownerUserId === 'string' && parsed.ownerUserId.trim()
            ? parsed.ownerUserId.trim()
            : undefined;
          entry = {
            text: parsed.text,
            attachmentCount: typeof parsed.attachmentCount === 'number' ? parsed.attachmentCount : 0,
            sourceOwner: typeof parsed.sourceOwner === 'string' ? parsed.sourceOwner : '',
            ...(ownerUserId ? { ownerUserId } : {}),
            savedAt: parsed.savedAt,
          };
          recoveredDraftMemory = entry;
        }
      }
    } catch {
      // fail-open: malformed or unavailable session storage falls back to no recovered draft.
    }
  }
  if (!entry) return null;
  if (options && 'currentUserId' in options) {
    return isRecoveredWorkspaceDraftOwnedBy(entry, options.currentUserId) ? entry : null;
  }
  return entry;
}

export function clearRecoveredWorkspaceDraft(): void {
  recoveredDraftMemory = null;
  try {
    persistenceAdapter?.write(RECOVERED_DRAFT_STORAGE_KEY, null);
  } catch {
    // fail-open: best-effort session storage removal for recovered draft cleanup.
  }
  for (const listener of recoveredDraftListeners) listener();
}

/**
 * Purge any recovered workspace draft unless it is explicitly owned by `nextUserId`.
 * Guests (`null`/empty), cross-account transitions, and legacy unscoped drafts are always cleared.
 */
export function purgeRecoveredWorkspaceDraftForOwner(nextUserId: string | null | undefined): void {
  const current = readRecoveredWorkspaceDraft();
  if (!current) return;
  if (!isRecoveredWorkspaceDraftOwnedBy(current, nextUserId)) {
    clearRecoveredWorkspaceDraft();
  }
}

export function subscribeRecoveredWorkspaceDraft(listener: () => void): () => void {
  recoveredDraftListeners.add(listener);
  return () => {
    recoveredDraftListeners.delete(listener);
  };
}
