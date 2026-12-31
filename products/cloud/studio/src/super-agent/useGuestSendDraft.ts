import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { GameCard } from '../../../shared/game-contract';
import { resourceAttachmentKey } from '../../../shared/resourceAttachmentKey';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { sanitizeV2EntityId, sanitizeV2Uuid } from '../../../tracking/v2/contract.ts';
import type { V2Page, V2PageScene, V2Studio } from '../../../tracking/v2/enums.ts';
import { useGuestSendPermission } from '../gameHostBoundary/guestSend';
import { currentReturnToPath } from '../motion/authRecoveryStore';
import { readSkillPreviews, type SkillPreviewText } from '../motion/studioDraftSession';
import { trackV2ElementViewed } from '../motion/trackingV2';
import type { DraftStudio } from './composerDraftTypes';
import { mentionsWithAutoSpace } from './composerInput';
import type { ComposerSnapshot } from './composerSnapshot';
import { snapshotFromSegments } from './nativeComposerDraft';
import { DEFAULT_MODE_COMPOSER_OPTIONS, type ModeComposerOptions } from './modeComposerHelpers';
import type { MotionGallerySelection, SuperAgentCreationModeId } from './ModeResourceShowcase';
import type { MotionSelection } from './motionComposerTracking';
import { consumeGuestDraft, logoutRevision, publicAttachments, saveGuestSendDraft, useGuestDraftBackup, type GuestDraft } from '../utils/guestDraftStore';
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
  inlineMentions?: { offset: number; attachmentKey: string; autoSpaceAfter?: true }[];
  skillPreviews?: SkillPreviewText[];
  previewHome?: GuestSendDraft;
};

export function consumeGuestSendDraft() {
  const saved = consumeGuestDraft<GuestSendDraft & { skillPreview?: SkillPreviewText }>('agent');
  if (saved) saved.skillPreviews = readSkillPreviews(saved.skillPreviews ?? saved.skillPreview);
  const home = saved?.previewHome;
  if (saved && home) {
    // The underlying Create draft is never a second send intent.
    saved.previewHome = typeof home.text === 'string' && home.composer === 'agent' && home.modeId === null
      ? {
          text: home.text, composer: 'agent', modeId: null, example: home.example,
          gameTemplate: home.gameTemplate, projectStarterId: home.projectStarterId, modeOptions: home.modeOptions,
          attachments: publicAttachments(home.attachments),
          inlineMentions: home.inlineMentions,
          templateAttachment: home.templateAttachment && publicAttachments([home.templateAttachment])[0],
        }
      : undefined;
  }
  return saved;
}

export interface GuestSendDraftBuildInput {
  text: string;
  returnTo?: string;
  segments?: ComposerSnapshot['segments'];
  skillPreviews?: SkillPreviewText[];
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
  previewHome?: GuestSendDraft;
}

// Offsets distinguish real chips from identical typed text without storing the whole brief twice.
export function guestComposerSnapshot(saved: GuestSendDraft): ComposerSnapshot {
  const { text, inlineMentions } = saved;
  const segments: ComposerSnapshot['segments'] = [];
  if (!Array.isArray(inlineMentions) || !inlineMentions.length) return { text, segments, mentions: [] };
  const attachments = new Map(saved.attachments?.map(item => [resourceAttachmentKey(item), item]));
  let cursor = 0;
  for (const mention of inlineMentions) {
    if (!Number.isInteger(mention?.offset) || mention.offset < cursor) continue;
    const { offset, attachmentKey } = mention;
    const item = attachments.get(attachmentKey);
    if (!item || !text.startsWith('@' + item.title, offset)) continue;
    if (cursor < offset) segments.push({ type: 'text', text: text.slice(cursor, offset) });
    const segment = { type: 'mention', attachmentKey, label: item.title, kind: item.kind } as const;
    cursor = offset + item.title.length + 1;
    if (mention.autoSpaceAfter === true && text[cursor] === ' ') mentionsWithAutoSpace.add(segment);
    segments.push(segment);
  }
  if (cursor < text.length) segments.push({ type: 'text', text: text.slice(cursor) });
  return snapshotFromSegments(segments, [...attachments.values()]);
}

export function buildGuestSendDraftSnapshot(input: GuestSendDraftBuildInput) {
  const attachments = publicAttachments(input.attachments);
  const publicKeys = new Set(attachments.map(resourceAttachmentKey));
  const inlineMentions: GuestSendDraft['inlineMentions'] = [];
  let offset = 0;
  for (const segment of input.segments ?? []) {
    if (segment.type === 'mention' && publicKeys.has(segment.attachmentKey)) {
      inlineMentions.push({
        offset, attachmentKey: segment.attachmentKey,
        ...(mentionsWithAutoSpace.has(segment) ? { autoSpaceAfter: true } : {}),
      });
    }
    offset += segment.type === 'mention' ? segment.label.length + 1 : segment.text.length;
  }
  const templateAttachment = input.templateAttachment && publicAttachments([input.templateAttachment])[0];
  const modeOptions = { ...input.modeOptions, codingWorkdir: '' };
  const hasOptions = modeOptions.explicitOptionKeys?.some(key => {
    const field = key.split('.')[0] as keyof ModeComposerOptions;
    return JSON.stringify(modeOptions[field]) !== JSON.stringify(DEFAULT_MODE_COMPOSER_OPTIONS[field]);
  });
  const hasContent = Boolean(
    input.text.trim() || input.skillPreviews?.length || input.gameTemplate || templateAttachment || input.projectStarterId || input.cloneUrl || attachments.length,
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
    ...(inlineMentions.length ? { inlineMentions } : {}),
    ...(input.skillPreviews?.length ? { skillPreviews: input.skillPreviews } : {}),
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
    returnTo: input.returnTo ?? currentReturnToPath(),
    savedAt: Date.now(),
    ...(input.autoSend && !selectionOnly ? { autoSend: true } : {}),
    ...(input.previewHome ? { previewHome: input.previewHome } : {}),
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
  identity: string;
  canSubmit: boolean;
  submittingRef: MutableRefObject<boolean>;
  activeModeId: SuperAgentCreationModeId | null | undefined;
  gameTemplateId: string | undefined;
  routeCtx: { page: V2Page; scene?: V2PageScene; studio: V2Studio; suppressed: boolean };
  getPageHideSnapshot: () => { hasSavedDraft: boolean; serializedDraft: string };
  onAutoSubmit: () => void | Promise<unknown>;
}) {
  const {
    active,
    cloudGuest,
    awaitingCloudIdentity,
    hasMessages,
    draftStudio,
    identity,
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
  const expected = useRef<string | null>(null);
  // Guest text stays in this editor after sign-in, so a refresh must keep it until it is sent.
  // Signing out or changing accounts moves the revision and ends that.
  const [mountRevision] = useState(logoutRevision);
  const carried = useRef(false);
  useEffect(() => {
    if (cloudGuest) carried.current = true;
  }, [cloudGuest]);
  const latestStudio = useRef(draftStudio);
  latestStudio.current = draftStudio;
  const canCarryDraft = () => carried.current && mountRevision !== undefined && mountRevision === logoutRevision();
  function saveRemainingGuestDraft(home: GuestSendDraftBuildInput | { returnTo: string }, skillPreviews: SkillPreviewText[]) {
    if (!canCarryDraft()) return;
    const { hasSavedDraft, serializedDraft } = buildGuestSendDraftSnapshot({
      text: '', gameTemplate: null, modeId: null, modeOptions: DEFAULT_MODE_COMPOSER_OPTIONS,
      appliedMoneyDefaultPortrait: false, cloneUrl: '', ...home, skillPreviews,
    });
    saveGuestSendDraft(hasSavedDraft, serializedDraft);
  }
  useGuestDraftBackup(active, identity, () => (cloudGuest || (!hasMessages && canCarryDraft()))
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
    if (!pending) return;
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
    void onAutoSubmitRef.current();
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

  function approvedSendId(saved: GuestSendDraft) {
    const autoSendId = resolveRestoredGuestAutoSendId(saved, cloudGuest);
    return autoSendId && permission?.approved === autoSendId ? autoSendId : null;
  }

  function onGuestDraftRestored(saved: GuestSendDraft) {
    carried.current = true;
    const autoSendId = approvedSendId(saved);
    if (autoSendId) {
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

  return { startAutoSend, clearPendingAutoSend, onGuestDraftRestored, saveRemainingGuestDraft, approvedSendId, verifyingLogin: permission?.verifying };
}
