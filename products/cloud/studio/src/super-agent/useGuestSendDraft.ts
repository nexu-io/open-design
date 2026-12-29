import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { CARRY_GUEST_SEND_DRAFT_KEY, STUDIO_LOGOUT_REVISION } from '../../../shared/draft-carry';
import type { GameCard } from '../../../shared/game-contract';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { sanitizeV2EntityId, sanitizeV2Uuid } from '../../../tracking/v2/contract.ts';
import type { V2Page, V2PageScene, V2Studio } from '../../../tracking/v2/enums.ts';
import { canAccessGuestDraft, useGuestSendPermission } from '../gameHostBoundary/guestSend';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { currentReturnToPath, matchesAuthReturnPath } from '../motion/authRecoveryStore';
import type { resolveInstantSignInContext } from './instantStarterComposer';
import { send as sendMotionReport } from '../motion/reporting';
import { trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import { DEFAULT_MODE_COMPOSER_OPTIONS, type ModeComposerOptions } from './ModeComposerControls';
import type { MotionGallerySelection, SuperAgentCreationModeId } from './ModeResourceShowcase';

// A cloud guest's draft, kept across refreshes while the login modal is open and across the sign-in
// round trip started from the send button (OPEND-6277 / OPEND-6439 / OPEND-6463 / OPEND-9112).
const GUEST_SEND_DRAFT_KEY = CARRY_GUEST_SEND_DRAFT_KEY;
const GUEST_SEND_DRAFT_TTL_MS = 30 * 60_000;

export type GuestSendDraft = {
  text: string;
  example: boolean;
  gameTemplate: GameCard | null;
  attachments?: readonly SuperAgentResourceAttachment[];
  templateAttachment?: SuperAgentResourceAttachment;
  instantHandoffRestore?: boolean;
  hiddenInstructions?: string;
  supportsChoiceCard?: boolean;
  projectStarterId?: string;
  motionGallery?: MotionGallerySelection;
  modeId?: SuperAgentCreationModeId | null;
  modeOptions?: ModeComposerOptions;
  appliedMoneyDefaultPortrait?: boolean;
  returnTo?: string;
  savedAt?: number;
  autoSend?: boolean;
  idempotencyKey?: string;
};

export interface GuestSendDraftBuildInput {
  text: string;
  example?: boolean;
  exampleText?: string;
  gameTemplate: GameCard | null;
  attachments?: readonly SuperAgentResourceAttachment[];
  templateAttachment?: SuperAgentResourceAttachment;
  instantHandoffRestore?: boolean;
  hiddenInstructions?: string;
  supportsChoiceCard?: boolean;
  projectStarterId?: string;
  motionGallery?: MotionGallerySelection | null;
  modeId: SuperAgentCreationModeId | null;
  modeOptions: ModeComposerOptions;
  appliedMoneyDefaultPortrait: boolean;
  cloneUrl: string;
  autoSend?: boolean;
  idempotencyKey?: string;
}

function publicAttachments(items?: readonly SuperAgentResourceAttachment[]) {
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

export function buildGuestSendDraftSnapshot(input: GuestSendDraftBuildInput) {
  const attachments = publicAttachments(input.attachments);
  const templateAttachment = input.templateAttachment && publicAttachments([input.templateAttachment])[0];
  const modeOptions = { ...input.modeOptions, codingWorkdir: '' };
  const hasOptions = modeOptions.explicitOptionKeys?.some(key => {
    const field = key.split('.')[0] as keyof ModeComposerOptions;
    return JSON.stringify(modeOptions[field]) !== JSON.stringify(DEFAULT_MODE_COMPOSER_OPTIONS[field]);
  });
  const draft: GuestSendDraft = {
    text: input.text,
    example: input.example ?? (Boolean(input.text.trim()) && input.exampleText === input.text),
    gameTemplate: input.gameTemplate,
    ...(attachments.length ? { attachments } : {}),
    ...(templateAttachment ? { templateAttachment } : {}),
    ...(input.instantHandoffRestore ? { instantHandoffRestore: true } : {}),
    ...(input.hiddenInstructions ? { hiddenInstructions: input.hiddenInstructions } : {}),
    ...(input.supportsChoiceCard ? { supportsChoiceCard: true } : {}),
    projectStarterId: input.projectStarterId,
    motionGallery: input.motionGallery ?? undefined,
    modeId: input.modeId,
    ...(input.modeId || input.gameTemplate || input.instantHandoffRestore || hasOptions ? { modeOptions } : {}),
    ...(input.appliedMoneyDefaultPortrait ? { appliedMoneyDefaultPortrait: true } : {}),
    returnTo: currentReturnToPath(),
    savedAt: Date.now(),
    ...(input.autoSend ? { autoSend: true } : {}),
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
  };
  const hasSavedDraft = Boolean(
    draft.text.trim() || draft.gameTemplate || draft.templateAttachment || draft.projectStarterId || input.cloneUrl || attachments.length || hasOptions,
  );
  return { draft, hasSavedDraft, serializedDraft: JSON.stringify(draft) };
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

export function consumeGuestSendDraft(): GuestSendDraft | null {
  try {
    if (!canAccessGuestDraft()) return null;
    const raw = readStorage('session', GUEST_SEND_DRAFT_KEY);
    if (raw === null) return null;
    const saved = JSON.parse(raw) as GuestSendDraft | null;
    if (!saved || (saved.returnTo && !matchesAuthReturnPath(saved.returnTo))) return null;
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

function resolveRestoredGuestAutoSendId(saved: GuestSendDraft, cloudGuest: boolean): string | null {
  if (cloudGuest || saved.autoSend !== true) return null;
  const authCancelled = typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).get('auth_cancelled') === '1';
  const isFresh = typeof saved.savedAt === 'number' && Date.now() - saved.savedAt <= GUEST_SEND_DRAFT_TTL_MS;
  if (!isFresh || authCancelled) return null;
  return saved.idempotencyKey ?? null;
}

export function useGuestSendDraftLifecycle(params: {
  active: boolean;
  cloudGuest: boolean;
  awaitingCloudIdentity: boolean;
  hasMessages: boolean;
  content: string;
  localMotionFiles: readonly File[];
  canSubmit: boolean;
  submittingRef: MutableRefObject<boolean>;
  activeModeId: SuperAgentCreationModeId | null | undefined;
  gameTemplateId: string | undefined;
  routeCtx: { page: V2Page; scene?: V2PageScene; studio: V2Studio; suppressed: boolean };
  getPageHideSnapshot: () => { hasSavedDraft: boolean; serializedDraft: string };
  onAutoSubmit: (key: string) => void | Promise<unknown>;
}) {
  const {
    active,
    cloudGuest,
    awaitingCloudIdentity,
    hasMessages,
    content,
    localMotionFiles,
    canSubmit,
    submittingRef,
    activeModeId,
    gameTemplateId,
    routeCtx,
    getPageHideSnapshot,
    onAutoSubmit,
  } = params;
  const permission = useGuestSendPermission();
  const [mountRevision] = useState(() => {
    try { return readStorage('local', STUDIO_LOGOUT_REVISION); }
    catch {
      // fail-open: Skip the backup if this editor's original session cannot be identified.
      return undefined;
    }
  });
  const [pending, setPending] = useState<string | null>(null);
  // Compare the selection by reference, even for batched replacements with identical metadata.
  const identity = useMemo(() => ({ content, localMotionFiles }), [content, localMotionFiles]);
  const latest = useRef(identity);
  latest.current = identity;
  const expected = useRef<typeof identity | null>(null);
  const getPageHideSnapshotRef = useRef(getPageHideSnapshot);
  getPageHideSnapshotRef.current = getPageHideSnapshot;
  const onAutoSubmitRef = useRef(onAutoSubmit);
  onAutoSubmitRef.current = onAutoSubmit;

  const startAutoSend = (key: string) => {
    if (!permission) return null;
    expected.current = identity;
    setPending(key);
    return permission.begin(key, key);
  };

  const clearPendingAutoSend = (key = pending) => {
    if (!key) return;
    permission?.revoke(key);
    setPending(current => current === key ? null : current);
  };

  // Persist unsent guest drafts on pagehide/reload (autoSend: false) so refreshing before Send or
  // clicking Header Sign In never loses typed input (OPEND-9112).
  useEffect(() => {
    if (!active || !cloudGuest || typeof window === 'undefined') return;
    const onPageHide = () => {
      try {
        if (mountRevision === undefined || mountRevision !== readStorage('local', STUDIO_LOGOUT_REVISION)) return;
        const existingRaw = readStorage('session', GUEST_SEND_DRAFT_KEY);
        if (existingRaw) {
          const existing = JSON.parse(existingRaw) as Partial<GuestSendDraft> | null;
          if (existing?.autoSend === true) return;
        }
        const { hasSavedDraft, serializedDraft } = getPageHideSnapshotRef.current();
        saveGuestSendDraft(hasSavedDraft, serializedDraft);
      } catch {
        // fail-open: storage unavailable during pagehide.
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, [active, cloudGuest, mountRevision]);

  // One-shot idempotent auto-send after a guest signs in from an explicit Send click.
  useEffect(() => {
    if (!pending) {
      expected.current = null;
      return;
    }
    expected.current ??= identity;
    if (!active || hasMessages || expected.current !== identity) {
      permission?.revoke(pending);
      setPending(null);
      return;
    }
    if (permission?.approved !== pending || cloudGuest || awaitingCloudIdentity || !canSubmit || submittingRef.current) return;
    const claimedKey = pending;
    setPending(null);
    if (!permission.claim(claimedKey)) return;
    if (!routeCtx.suppressed) {
      const autoWorkId = gameTemplateId ? sanitizeV2EntityId(gameTemplateId) : undefined;
      const autoEntryId = sanitizeV2Uuid(claimedKey);
      trackV2ElementViewed({
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'onboarding',
        element: 'handoff',
        hook_id: 'onboarding_signin',
        ...(autoEntryId ? { entry_id: autoEntryId } : {}),
        ...(autoWorkId ? { work_id: autoWorkId } : {}),
      }, { viewKey: `guest_autosend:${claimedKey}`, studio: activeModeId === 'game' ? 'game' : routeCtx.studio });
    }
    void onAutoSubmitRef.current(claimedKey);
  }, [
    pending, permission,
    active,
    cloudGuest,
    awaitingCloudIdentity,
    hasMessages,
    identity,
    canSubmit,
    submittingRef,
    activeModeId,
    gameTemplateId,
    routeCtx.page,
    routeCtx.scene,
    routeCtx.studio,
    routeCtx.suppressed,
  ]);

  function onGuestDraftRestored(saved: GuestSendDraft) {
    const autoSendId = resolveRestoredGuestAutoSendId(saved, cloudGuest);
    if (autoSendId && permission?.approved === autoSendId) {
      expected.current = null;
      setPending(autoSendId);
    }
    if (routeCtx.suppressed) return;
    const picked = saved.gameTemplate && !saved.gameTemplate.multiplayer ? saved.gameTemplate : null;
    const restoredWorkId = picked ? sanitizeV2EntityId(picked.id) : undefined;
    const restoredEntryId = sanitizeV2Uuid(saved.idempotencyKey);
    trackV2ElementViewed({
      page: routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'onboarding',
      element: 'handoff',
      hook_id: 'onboarding_signin',
      ...(restoredEntryId ? { entry_id: restoredEntryId } : {}),
      ...(restoredWorkId ? { work_id: restoredWorkId } : {}),
    }, { viewKey: `guest_draft_resumed:${restoredEntryId ?? restoredWorkId ?? saved.modeId ?? 'default'}`, studio: picked ? 'game' : routeCtx.studio });
  }

  function canRedirect(references: number, uploading: boolean, reportIncomplete: () => void) {
    if (!references && !localMotionFiles.length && !uploading) return true;
    reportIncomplete();
    return false;
  }

  return {
    hosted: permission?.hosted ? permission : null, canRedirect, startAutoSend, clearPendingAutoSend, onGuestDraftRestored,
    verifyingLogin: permission?.verifying, isUnchanged: () => latest.current === identity,
  };
}

export function trackGuestSignIn(
  { hookId, entryId, studioId }: ReturnType<typeof resolveInstantSignInContext>,
  routeCtx: { page: V2Page; scene?: V2PageScene },
) {
  sendMotionReport('ui_click', {
    page_name: 'creative_studio', area: studioId ? 'game_composer' : 'asset_create',
    element: 'sign_in', hook_id: hookId, entry_id: entryId, ...(studioId ? { studio_id: studioId } : {}),
  });
  trackV2ElementClicked({
    page: routeCtx.page, ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
    area: 'composer', element: 'sign_in', hook_id: 'onboarding_signin', entry_id: entryId,
  }, { studio: studioId ?? 'super_agent', workType: studioId === 'game' ? 'game' : 'none' });
}
