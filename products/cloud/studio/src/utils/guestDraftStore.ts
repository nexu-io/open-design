import { useCallback, useEffect, useRef } from 'react';
import { CARRY_GUEST_SEND_DRAFT_KEY as GUEST_SEND_DRAFT_KEY, STUDIO_LOGOUT_REVISION } from '../../../shared/draft-carry';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { canAccessGuestDraft } from '../gameHostBoundary/guestSend';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { currentReturnToPath, matchesAuthReturnPath } from '../motion/authRecoveryStore';

type Composer = 'agent' | 'design' | 'home' | `studio:${string}`;

export type GuestDraft = {
  composer?: Composer;
  modeId?: string | null;
  text: string;
  returnTo?: string;
  autoSend?: boolean;
  idempotencyKey?: string;
  attachments?: readonly SuperAgentResourceAttachment[];
  templateAttachment?: SuperAgentResourceAttachment;
};

// One storage record holds every composer's unsent work, so account checks, sign-out and the sign-in
// return cover all of it. The newest save is the record itself; the others wait in `parked`.
type StoredDraft = GuestDraft & { parked?: GuestDraft[] };

// Before Design shared this key, all unnamed drafts belonged to the main composer.
const composerOf = (draft: GuestDraft): Composer => draft.composer ?? 'agent';
// The main composer serves several studios, and each of them has its own unsent work.
const ownerOf = (draft: GuestDraft) => composerOf(draft) === 'agent' && draft.modeId ? `agent:${draft.modeId}` : composerOf(draft);

function splitDrafts(raw: string | null): GuestDraft[] {
  const stored = raw === null ? null : JSON.parse(raw) as StoredDraft | null;
  if (!stored || typeof stored !== 'object') return [];
  const { parked, ...current } = stored;
  return [current, ...(Array.isArray(parked) ? parked.filter(item => item && typeof item === 'object') : [])];
}

function joinDrafts([current, ...parked]: GuestDraft[]): string | null {
  // Only the current record may carry a Send. A parked one always waits for its editor.
  return current ? JSON.stringify(parked.length
    ? { ...current, parked: parked.map(({ autoSend: _, ...item }) => item) } : current) : null;
}

const readDrafts = () => splitDrafts(readStorage('session', GUEST_SEND_DRAFT_KEY));
const writeDrafts = (drafts: GuestDraft[]) => writeStorage('session', GUEST_SEND_DRAFT_KEY, joinDrafts(drafts));

export function publicAttachments(items?: readonly SuperAgentResourceAttachment[]) {
  const result: SuperAgentResourceAttachment[] = [];
  if (!Array.isArray(items)) return result;
  for (const item of items) {
    if (typeof item?.id !== 'string' || !item.id || typeof item.title !== 'string') continue;
    const { id, kind, title, scenario } = item;
    if (kind === 'social-template') {
      // The restored card and upload chip need these public catalog fields.
      const { subtitle, thumbnailUrl, previewUrl, uploadLabel, submitHint } = item;
      const display = Object.entries({ subtitle, thumbnailUrl, previewUrl, uploadLabel, submitHint })
        .filter(([, value]) => typeof value === 'string');
      result.push({ id, kind, title, ...Object.fromEntries(display) });
      continue;
    }
    const catalogKit = kind === 'brand-kit' && /^catalog:.+/.test(id);
    // A catalog workflow can be reselected by id. A specific run cannot.
    const catalogWorkflow = kind === 'workflow' && !item.runId && !item.versionId && !item.workflowChannel;
    if (!catalogKit && !catalogWorkflow && !['skill', 'design-skill', 'design-template', 'motion-template'].includes(kind)) continue;
    const design = kind === 'design-template' || kind === 'design-skill';
    result.push({ id, kind, title, ...(design && typeof scenario === 'string' ? { scenario } : {}) });
  }
  return result;
}

export function saveGuestSendDraft(hasSavedDraft: boolean, serializedDraft: string): void {
  if (!hasSavedDraft) return;
  try {
    if (!canAccessGuestDraft()) return;
    const draft = JSON.parse(serializedDraft) as GuestDraft;
    let others: GuestDraft[] = [];
    try {
      others = readDrafts().filter(item => ownerOf(item) !== ownerOf(draft));
    } catch {
      // fail-open: an unreadable record has nothing to keep.
    }
    // An unsent draft never replaces a Send that is waiting for sign-in.
    const pendingSend = draft.autoSend !== true && others[0]?.autoSend === true ? others.shift() : undefined;
    writeDrafts([...(pendingSend ? [pendingSend] : []), draft, ...others]);
  } catch {
    // fail-open: storage unavailable; continue sign-in without keeping the draft.
  }
}

export function clearMatchingGuestSendDraft(serializedDraft: string): void {
  try {
    const { autoSend: _, ...waiting } = JSON.parse(serializedDraft) as GuestDraft;
    const drafts = readDrafts();
    const rest = drafts.filter(item => {
      const text = JSON.stringify(item);
      return text !== serializedDraft && text !== JSON.stringify(waiting);
    });
    if (rest.length !== drafts.length) writeDrafts(rest);
  } catch {
    // fail-open: best-effort sessionStorage cleanup when unavailable.
  }
}

export function consumeGuestDraft<T extends GuestDraft = GuestDraft>(composer: Composer): T | null {
  try {
    if (!canAccessGuestDraft()) return null;
    const drafts = readDrafts();
    // The URL may already point at a lazy page while the previous composer is still mounted.
    const saved = drafts.find(item => composerOf(item) === composer
      && (!item.returnTo || matchesAuthReturnPath(item.returnTo))) as T | undefined;
    if (!saved) return null;
    writeDrafts(drafts.filter(item => item !== saved));
    if (typeof saved.text !== 'string') return null;
    if (saved.attachments) saved.attachments = publicAttachments(saved.attachments);
    if (saved.templateAttachment) saved.templateAttachment = publicAttachments([saved.templateAttachment])[0];
    return saved;
  } catch (error) {
    console.warn('[useGuestSendDraft] Could not restore the session draft', error instanceof Error ? error.name : 'UnknownError');
    return null;
  }
}

export function logoutRevision() {
  try {
    return readStorage('local', STUDIO_LOGOUT_REVISION);
  } catch {
    // fail-open: skip the backup when the editor's session cannot be identified.
    return undefined;
  }
}

/**
 * `contentKey` changes with the unsent content, so the draft keeps the address where it was written.
 * `slot` names the page a shared editor is showing. Changing it counts as leaving the previous page.
 */
export function useGuestDraftBackup(
  enabled: boolean,
  contentKey: string,
  getSnapshot: () => { hasSavedDraft: boolean; serializedDraft: string; pendingIdempotencyKey?: string | null },
  slot = '',
) {
  const lastSaved = useRef(new Map<string, string>());
  const getSnapshotRef = useRef<typeof getSnapshot | null>(getSnapshot);
  getSnapshotRef.current = getSnapshot;
  // By the time an effect is cleaned up, the ref above may already describe the next page.
  const committedSnapshotRef = useRef<typeof getSnapshot | null>(null);
  useEffect(() => { committedSnapshotRef.current = getSnapshot; });
  const written = useRef<{ path: string; revision: string | null | undefined }>(null);
  useEffect(() => {
    if (enabled) written.current = { path: currentReturnToPath(), revision: logoutRevision() };
  }, [enabled, contentKey, slot]);
  // Persist unsent guest drafts on pagehide/reload (autoSend: false) so refreshing before Send or
  // clicking Header Sign In never loses typed input (OPEND-9112). Moving to another page fires no
  // pagehide, and a later sign-in there reloads the document, so leaving the editor saves too.
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const saves = lastSaved.current;
    const previous = saves.get(slot);
    if (previous) clearMatchingGuestSendDraft(previous);
    saves.delete(slot);
    const save = (snapshot = getSnapshotRef.current?.(), returnTo?: string) => {
      try {
        if (!snapshot) return;
        const { hasSavedDraft, pendingIdempotencyKey } = snapshot;
        const serializedDraft = hasSavedDraft && returnTo
          ? JSON.stringify({ ...JSON.parse(snapshot.serializedDraft) as GuestDraft, returnTo }) : snapshot.serializedDraft;
        if (hasSavedDraft) {
          const owner = ownerOf(JSON.parse(serializedDraft) as GuestDraft);
          // A selection-only draft still belongs to the pending sign-in even though it cannot auto-send.
          if (readDrafts().some(item => ownerOf(item) === owner && (item.autoSend === true
            || (pendingIdempotencyKey && item.idempotencyKey === pendingIdempotencyKey)))) return;
        }
        saveGuestSendDraft(hasSavedDraft, serializedDraft);
        if (hasSavedDraft) saves.set(slot, serializedDraft);
      } catch {
        // fail-open: storage unavailable while leaving.
      }
    };
    const onPageHide = () => save();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      // The address may already be the next page's.
      // Text written before a sign-out never belongs to whoever comes next.
      if (written.current && written.current.revision === logoutRevision()) save(committedSnapshotRef.current?.(), written.current.path);
    };
  }, [enabled, slot]);

  // A page restored from the back-forward cache can still have its last snapshot in storage.
  return useCallback(() => {
    // Sending or signing out can unmount the editor before it renders empty.
    getSnapshotRef.current = null;
    committedSnapshotRef.current = null;
    lastSaved.current.forEach(clearMatchingGuestSendDraft);
    lastSaved.current.clear();
  }, []);
}
