import { useCallback, useEffect, useRef } from 'react';
import { CARRY_GUEST_SEND_DRAFT_KEY as GUEST_SEND_DRAFT_KEY, STUDIO_LOGOUT_REVISION } from '../../../shared/draft-carry';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { canAccessGuestDraft } from '../gameHostBoundary/guestSend';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { matchesAuthReturnPath } from '../motion/authRecoveryStore';

type Composer = 'agent' | 'design' | 'home' | `studio:${string}`;

export type GuestDraft = {
  composer?: Composer;
  text: string;
  returnTo?: string;
  autoSend?: boolean;
  attachments?: readonly SuperAgentResourceAttachment[];
  templateAttachment?: SuperAgentResourceAttachment;
};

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
    if (!catalogKit && !['skill', 'design-skill', 'design-template', 'motion-template'].includes(kind)) continue;
    const design = kind === 'design-template' || kind === 'design-skill';
    result.push({ id, kind, title, ...(design && typeof scenario === 'string' ? { scenario } : {}) });
  }
  return result;
}

export function saveGuestSendDraft(hasSavedDraft: boolean, serializedDraft: string): void {
  if (!hasSavedDraft) return;
  try {
    if (canAccessGuestDraft()) writeStorage('session', GUEST_SEND_DRAFT_KEY, serializedDraft);
  } catch {
    // fail-open: storage unavailable; continue sign-in without keeping the draft.
  }
}

export function clearMatchingGuestSendDraft(serializedDraft: string): void {
  try {
    if (readStorage('session', GUEST_SEND_DRAFT_KEY) === serializedDraft) {
      writeStorage('session', GUEST_SEND_DRAFT_KEY, null);
    }
  } catch {
    // fail-open: best-effort sessionStorage cleanup when unavailable.
  }
}

export function consumeGuestDraft<T extends GuestDraft = GuestDraft>(composer: Composer): T | null {
  try {
    if (!canAccessGuestDraft()) return null;
    const raw = readStorage('session', GUEST_SEND_DRAFT_KEY);
    if (raw === null) return null;
    const saved = JSON.parse(raw) as T | null;
    if (!saved || (saved.returnTo && !matchesAuthReturnPath(saved.returnTo))) return null;
    // The URL may already point at a lazy page while the previous composer is still mounted.
    // Before Design shared this key, all unnamed drafts belonged to the main composer.
    const { composer: owner = 'agent' } = saved;
    if (owner !== composer) return null;
    writeStorage('session', GUEST_SEND_DRAFT_KEY, null);
    if (typeof saved.text !== 'string') return null;
    if (saved.attachments) saved.attachments = publicAttachments(saved.attachments);
    if (saved.templateAttachment) saved.templateAttachment = publicAttachments([saved.templateAttachment])[0];
    return saved;
  } catch (error) {
    console.warn('[useGuestSendDraft] Could not restore the session draft', error instanceof Error ? error.name : 'UnknownError');
    return null;
  }
}

export function useGuestDraftPageHide(
  enabled: boolean,
  getSnapshot: () => { hasSavedDraft: boolean; serializedDraft: string },
  mountRevision?: string | null,
) {
  const checksRevision = arguments.length > 2;
  const lastSaved = useRef<string | null>(null);
  const getPageHideSnapshotRef = useRef(getSnapshot);
  getPageHideSnapshotRef.current = getSnapshot;
  // Persist unsent guest drafts on pagehide/reload (autoSend: false) so refreshing before Send or
  // clicking Header Sign In never loses typed input (OPEND-9112).
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const onPageHide = () => {
      try {
        if (checksRevision && (mountRevision === undefined || mountRevision !== readStorage('local', STUDIO_LOGOUT_REVISION))) return;
        const existingRaw = readStorage('session', GUEST_SEND_DRAFT_KEY);
        if (existingRaw) {
          const existing = JSON.parse(existingRaw) as Partial<GuestDraft> | null;
          if (existing?.autoSend === true) return;
        }
        const { hasSavedDraft, serializedDraft } = getPageHideSnapshotRef.current();
        saveGuestSendDraft(hasSavedDraft, serializedDraft);
        if (hasSavedDraft) lastSaved.current = serializedDraft;
      } catch {
        // fail-open: storage unavailable during pagehide.
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, [enabled, checksRevision, mountRevision]);

  // A page restored from the back-forward cache can still have its last snapshot in storage.
  return useCallback(() => {
    if (lastSaved.current) clearMatchingGuestSendDraft(lastSaved.current);
    lastSaved.current = null;
  }, []);
}
