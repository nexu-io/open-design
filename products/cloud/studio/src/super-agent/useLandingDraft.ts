import { useCallback, useEffect, useRef, useState } from 'react';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { STUDIO_LOGOUT_REVISION } from '../../../shared/draft-carry';
import { currentGameUrl } from '../gameHostBoundary/chrome';
import { holdSuperAgentHandoff } from '../motion/superAgentHandoff';
import { getPrivateSwrIdentity, subscribePrivateStorageInvalidation } from '../motion/swrCache';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { landingRequest, silentLandingRestore, type LandingEntry } from './optimisticHandoff';
import { peekLandingHomeHandoffId, sameHostedAccountIdentity, type HostedAccountIdentity } from './landingHomeHandoff';

export function pageOwnerChanged(owner: HostedAccountIdentity) {
  const page = getPrivateSwrIdentity();
  return Boolean(page && owner.userId && owner.workspaceId && page !== `${owner.userId}:${owner.workspaceId}`);
}

export type LandingEditor = {
  requestId?: string;
  prompt: string;
  attachments: NonNullable<SuperAgentHandoffPayload['attachments']>;
  busy: boolean;
  occupied: boolean;
  detach?: () => void;
  hasLandingInput?: () => boolean;
};
type StoredDraft = {
  owner: HostedAccountIdentity;
  payload: SuperAgentHandoffPayload;
  revision: string | null;
  submitted?: { id: string; prompt: string; files: string };
};

export const reattachFiles = 'Please add the attachments again here.';
export const transferFailed = 'Your prompt could not be transferred. Resubmit it from the homepage.';

type DraftOptions = {
  active: boolean;
  cloudGuest: boolean;
  cloudAccountEpoch: number;
  chatId: string | null;
  applyPendingHandoff: () => void;
  consumeSource?: (id: string) => void;
  resetLandingEditor?: () => void;
  onNotice?: (message: string) => void;
};
const key = 'om:studio:landing-draft:v1';

function logoutRevision() {
  return safeLocalStorage()?.getItem(STUDIO_LOGOUT_REVISION) ?? null;
}

function readDraft(): StoredDraft | null {
  try {
    const storage = safeSessionStorage();
    const saved: StoredDraft | null = JSON.parse(storage?.getItem(key) ?? 'null');
    if (!saved) return null;
    const { owner, payload, revision } = saved;
    if (owner?.appUserId && owner.workspaceId && revision === logoutRevision() &&
      typeof payload?.prompt === 'string' && payload.requestId && payload.autoSend === false &&
      (!payload.attachments || Array.isArray(payload.attachments)) &&
      (payload.prompt.trim() || payload.attachments?.length)) return saved;
    storage?.removeItem(key);
  } catch {
    // fail-open: unreadable drafts cannot populate the composer.
  }
  return null;
}

function saveDraft(draft: StoredDraft) {
  try {
    const storage = safeSessionStorage();
    if (!storage || draft.revision !== logoutRevision()) return false;
    const encoded = JSON.stringify(draft);
    storage.setItem(key, encoded);
    return storage.getItem(key) === encoded;
  } catch {
    // fail-open: keep the original in IndexedDB for recovery.
    return false;
  }
}

function removeDraft(id?: string) {
  if (id && readDraft()?.payload.requestId !== id) return;
  try { safeSessionStorage()?.removeItem(key); } catch { /* Storage can become unavailable. */ }
}

export function useLandingDraft(options: DraftOptions, identify: () => Promise<HostedAccountIdentity | 'signed-out' | 'incomplete' | null>) {
  const { active, cloudGuest, cloudAccountEpoch, chatId } = options;
  const latest = useRef(options);
  latest.current = options;
  const editor = useRef<LandingEditor | null>(null);
  const current = useRef<StoredDraft | null>(null);
  const clear = useCallback((id?: string) => {
    if (!id || id === current.current?.payload.requestId) current.current = null;
    removeDraft(id);
  }, []);
  const leave = useCallback(() => {
    const id = current.current?.payload.requestId;
    clear();
    if (id && id === editor.current?.requestId) latest.current.resetLandingEditor?.();
  }, [clear]);
  useEffect(() => subscribePrivateStorageInvalidation(leaving => { if (leaving) leave(); }), [leave]);

  const failed = useRef(false);
  const persist = useCallback((draft: StoredDraft, { temporary = false, submitting = false } = {}) => {
    const saved = !temporary && saveDraft(draft);
    if (!saved && (submitting || !failed.current)) latest.current.onNotice?.('Your prompt was not saved. Copy it before leaving this page.');
    failed.current = !saved;
    return saved;
  }, []);

  const [recovery, setRecovery] = useState(0);
  const recoverPending = useCallback((id: string) => {
    const saved = !window.opener && readDraft();
    // A still-mounted queued submission must expire normally.
    if (!saved || saved.payload.requestId !== id || current.current) return false;
    // Reuse the normal account-checked restore after the expired link has been removed.
    setRecovery(value => value + 1);
    return true;
  }, []);

  useEffect(() => () => { current.current = null; }, []);
  const submissionSource = useCallback((draft: StoredDraft) => {
    if (draft !== current.current || !draft.payload.requestId) {
      latest.current.onNotice?.(transferFailed);
      return false;
    }
    return draft.payload.requestId;
  }, []);

  const actions = useCallback((draft: StoredDraft): NonNullable<LandingEntry[typeof landingRequest]> => ({
    consumeLanding() {
      const source = submissionSource(draft);
      if (!source) return false;
      clear(source);
      latest.current.consumeSource?.(source);
      return true;
    },
    // Pin ordinary submissions before clearing the editor. A reload can outlive the response.
    prepareLanding(prompt, attachments) {
      const source = submissionSource(draft);
      if (!source) return false;
      const files = JSON.stringify(attachments);
      const prior = draft.submitted;
      const same = prior && prior.prompt === prompt && prior.files === files;
      const id = same ? prior.id : prior ? crypto.randomUUID() : source;
      draft.submitted = { id, prompt, files };
      draft.payload = { ...draft.payload, prompt, attachments };
      return persist(draft, { submitting: true }) && id;
    },
  }), [submissionSource, clear, persist]);

  const sourceId = useCallback((requestId: string) => {
    const draft = current.current;
    return draft?.submitted?.id === requestId ? draft.payload.requestId! : requestId;
  }, []);

  const restore = useCallback((saved: StoredDraft) => {
    current.current = saved;
    const { prompt, attachments, requestId, mode, contextTags, hiddenInstructions } = saved.payload;
    const entry = { prompt, attachments, requestId, mode, contextTags, hiddenInstructions, autoSend: false,
      newChat: true, [silentLandingRestore]: true, [landingRequest]: actions(saved) };
    holdSuperAgentHandoff(entry);
    latest.current.applyPendingHandoff();
  }, [actions]);

  const keepExisting = useCallback((id: string, owner: HostedAccountIdentity | null, queued: boolean) => {
    const snapshot = editor.current;
    if (snapshot?.occupied || snapshot?.hasLandingInput?.() || (!queued && snapshot?.busy)) return true;
    const stored = owner && !window.opener ? readDraft() : null;
    if (!owner || !stored || stored.payload.requestId === id || !sameHostedAccountIdentity(stored.owner, owner)) return false;
    // A previous visit can have a saved draft even before this page has rendered its text.
    restore(stored);
    return true;
  }, [restore]);

  useEffect(() => {
    if (cloudGuest) { leave(); return; }
    if (!active || chatId || window.opener) return;
    const url = currentGameUrl();
    if (!/\/agent\/?$/.test(url.pathname) || url.searchParams.has('prompt') || url.searchParams.has('remix') ||
      peekLandingHomeHandoffId(url.search)) return;
    const saved = readDraft();
    if (!saved) return;
    let cancelled = false;
    void identify().then(owner => {
      if (cancelled || currentGameUrl().href !== url.href || !owner || owner === 'incomplete') return;
      if (owner !== 'signed-out' && !owner.workspaceId) return;
      if (readDraft()?.payload.requestId !== saved.payload.requestId) return;
      if (owner === 'signed-out' || !sameHostedAccountIdentity(owner, saved.owner)) { leave(); return; }
      if (current.current || editor.current?.busy || editor.current?.occupied) return;
      if (pageOwnerChanged(owner)) {
        latest.current.onNotice?.('Switch back to the original account and workspace to retrieve your prompt.');
        return;
      }
      restore(saved);
    });
    return () => { cancelled = true; };
  }, [active, chatId, cloudAccountEpoch, cloudGuest, identify, leave, recovery, restore]);

  const remember = useCallback((
    owner: HostedAccountIdentity, payload: LandingEntry, temporary: boolean,
  ) => {
    failed.current = false;
    const saved = !window.opener && readDraft();
    let submitted: StoredDraft['submitted'];
    if (saved && saved.payload.requestId === payload.requestId && sameHostedAccountIdentity(saved.owner, owner)) {
      submitted = saved.submitted;
      payload.prompt = saved.payload.prompt;
      payload.attachments = saved.payload.attachments;
      payload.autoSend = false;
    }
    let revision;
    try { revision = logoutRevision(); } catch {
      // fail-open: keep the original and warn if the logout marker cannot be checked.
      temporary = true;
    }
    if (payload.autoSend && payload.requestId) {
      submitted = { id: payload.requestId, prompt: payload.prompt, files: JSON.stringify(payload.attachments ?? []) };
    }
    const draft = {
      owner, payload: { ...payload, autoSend: false }, revision: revision ?? null, submitted,
    };
    payload[landingRequest] = actions(draft);
    current.current = draft;
    return persist(draft, { temporary });
  }, [actions, persist]);

  const onEditor = useCallback((state: LandingEditor) => {
    editor.current = state;
    const draft = current.current;
    if (!draft || state.busy || !state.requestId || draft.payload.requestId !== state.requestId) return;
    if (!state.prompt && !state.attachments.length) {
      clear(state.requestId);
      state.detach?.();
      latest.current.consumeSource?.(state.requestId);
      return;
    }
    const { prompt, attachments } = state;
    if (!failed.current && draft.payload.prompt === prompt && draft.payload.attachments === attachments) return true;
    draft.payload = { ...draft.payload, prompt, attachments };
    return persist(draft);
  }, [clear, persist]);

  return { remember, clear, onEditor, keepExisting, sourceId, recoverPending };
}
