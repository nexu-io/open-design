import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { GameCard } from '../../../shared/game-contract';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { sanitizeV2EntityId, sanitizeV2Uuid } from '../../../tracking/v2/contract.ts';
import type { V2Page, V2PageScene, V2Studio } from '../../../tracking/v2/enums.ts';
import { useGuestSendPermission } from '../gameHostBoundary/guestSend';
import { currentReturnToPath } from '../motion/authRecoveryStore';
import type { resolveInstantSignInContext } from './instantStarterComposer';
import type { DraftStudio } from './composerDraftTypes';
import { send as sendMotionReport } from '../motion/reporting';
import { trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import { DEFAULT_MODE_COMPOSER_OPTIONS, type ModeComposerOptions } from './ModeComposerControls';
import type { MotionGallerySelection, SuperAgentCreationModeId } from './ModeResourceShowcase';
import type { MotionSelection } from './motionComposerTracking';
import { consumeGuestDraft, logoutRevision, publicAttachments, useGuestDraftBackup, type GuestDraft } from '../utils/guestDraftStore';
export { clearMatchingGuestSendDraft, saveGuestSendDraft } from '../utils/guestDraftStore';

// A cloud guest's draft, kept across refreshes while the login modal is open and across the sign-in
// round trip started from the send button (OPEND-6277 / OPEND-6439 / OPEND-6463 / OPEND-9112).
const GUEST_SEND_DRAFT_TTL_MS = 30 * 60_000;

export type GuestSendDraft = GuestDraft & {
  example: boolean;
  gameTemplate: GameCard | null;
  instantHandoffRestore?: boolean;
  hiddenInstructions?: string;
  supportsChoiceCard?: boolean;
  projectStarterId?: string;
  motionGallery?: MotionGallerySelection;
  motionSelection?: MotionSelection;
  modeId?: SuperAgentCreationModeId | null;
  modeOptions?: ModeComposerOptions;
  appliedMoneyDefaultPortrait?: boolean;
  savedAt?: number;
};

export function consumeGuestSendDraft() {
  return consumeGuestDraft<GuestSendDraft>('agent');
}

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
  motionSelection?: MotionSelection;
  hasLocalMotionFiles?: boolean;
  modeId: SuperAgentCreationModeId | null;
  modeOptions: ModeComposerOptions;
  appliedMoneyDefaultPortrait: boolean;
  cloneUrl: string;
  autoSend?: boolean;
  idempotencyKey?: string;
}

export function buildGuestSendDraftSnapshot(input: GuestSendDraftBuildInput) {
  const attachments = publicAttachments(input.attachments);
  const templateAttachment = input.templateAttachment && publicAttachments([input.templateAttachment])[0];
  const modeOptions = { ...input.modeOptions, codingWorkdir: '' };
  const hasOptions = modeOptions.explicitOptionKeys?.some(key => {
    const field = key.split('.')[0] as keyof ModeComposerOptions;
    return JSON.stringify(modeOptions[field]) !== JSON.stringify(DEFAULT_MODE_COMPOSER_OPTIONS[field]);
  });
  const hasContent = Boolean(
    input.text.trim() || input.gameTemplate || templateAttachment || input.projectStarterId || input.cloneUrl || attachments.length,
  );
  // Local files stay in memory. After a redirect the selection alone cannot be sent.
  const selectionOnly = !hasContent && input.hasLocalMotionFiles && input.motionSelection && input.motionSelection.category !== 'none';
  const keepOptions = hasOptions || (!selectionOnly && (input.modeId || input.gameTemplate || input.instantHandoffRestore));
  const draft: GuestSendDraft = {
    composer: 'agent',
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
    ...(input.motionSelection ? { motionSelection: input.motionSelection } : {}),
    modeId: input.modeId,
    ...(keepOptions ? { modeOptions } : {}),
    ...(input.appliedMoneyDefaultPortrait ? { appliedMoneyDefaultPortrait: true } : {}),
    returnTo: currentReturnToPath(),
    savedAt: Date.now(),
    ...(input.autoSend && !selectionOnly ? { autoSend: true } : {}),
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
  };
  const hasSavedDraft = Boolean(hasContent || hasOptions || selectionOnly);
  return { draft, hasSavedDraft, serializedDraft: JSON.stringify(draft) };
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
  draftStudio: DraftStudio | null;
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
    draftStudio,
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
  const [pending, setPending] = useState<string | null>(null);
  // Compare the selection by reference, even for batched replacements with identical metadata.
  const identity = useMemo(() => ({ content, localMotionFiles }), [content, localMotionFiles]);
  const latest = useRef(identity);
  latest.current = identity;
  const expected = useRef<typeof identity | null>(null);
  // Guest text stays in this editor after sign-in, so a refresh must keep it until it is sent.
  // Signing out or changing accounts moves the revision and ends that.
  const [mountRevision] = useState(logoutRevision);
  const carried = useRef(false);
  useEffect(() => {
    if (cloudGuest) carried.current = true;
  }, [cloudGuest]);
  const latestStudio = useRef(draftStudio);
  latestStudio.current = draftStudio;
  // Text written before a sign-out in this tab belongs to the previous visitor.
  const writtenRevision = useRef(mountRevision);
  useEffect(() => {
    if (cloudGuest) writtenRevision.current = logoutRevision();
  }, [cloudGuest, content]);
  useGuestDraftBackup(active, content, () => ((cloudGuest && writtenRevision.current !== undefined && writtenRevision.current === logoutRevision())
    || (carried.current && !hasMessages && mountRevision !== undefined && mountRevision === logoutRevision()))
    // Media modes without a studio hand their live text to the next page.
    && (draftStudio !== null || latestStudio.current === null)
    ? { ...getPageHideSnapshot(), pendingIdempotencyKey: pending }
    : { hasSavedDraft: false, serializedDraft: '' }, draftStudio ?? '');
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
    carried.current = true;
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
