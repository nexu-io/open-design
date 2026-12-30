import { useEffect } from 'react';
import type { DesignScenarioId } from '../../../shared/design-project';
import type { GameGenre } from '../../../shared/game-contract';
import type {
  SuperAgentChat,
  SuperAgentPromptSegment,
  SuperAgentResourceAttachment,
} from '../../../shared/super-agent';
import { generateRandomUuid, normalizeHookId, sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import type { V2Page, V2PageScene, V2Studio } from '../../../tracking/v2/enums.ts';
import type { Translate } from '../i18n/messages';
import { findStarterBundledGame } from '../motion/game/starterBundledGames';
type GameCard = NonNullable<ReturnType<typeof findStarterBundledGame>>;
import { trackV2ElementClicked, trackV2ElementViewed, type V2ClientEventContext } from '../motion/trackingV2';
import { hasEntitlementModalListeners, usesEmbeddedGuestSignIn } from '../motion/entitlementModalBus';
import { send as sendMotionReport } from '../motion/reporting';
import { buildGuestSendDraftSnapshot, type GuestSendDraftBuildInput } from './useGuestSendDraft';
import type { SuperAgentChoiceCardDraft } from './ChoiceCard';
import type { ComposerSnapshot } from './ConversationPromptEditor';
import type { SuperAgentCreationModeId } from './ModeResourceShowcase';
import {
  buildInstantStarterTemplateAttachment,
  formatInstantCustomizeOptionValue,
  isInstantStarterChat,
  resolveInstantStarterMatch,
  resolveInstantStarterTrackingMeta,
  type InstantStarterHandoff,
  type InstantStarterMatch,
  type InstantStarterRunOrigin,
} from './instantStarterPool';
import {
  DEFAULT_RANDOM_INSPIRATION_IDS,
  type PromptStarterStudio,
} from './studioPromptStarters';
import { resolveStarterPromptTabAttribution } from './starterPromptAttribution';
import { DEFAULT_MODE_COMPOSER_OPTIONS, type ModeComposerOptions } from './ModeComposerControls';

type RouteTrackingCtx = {
  page: V2Page;
  scene?: V2PageScene;
  studio: V2Studio | 'none';
  suppressed: boolean;
};

export type InstantHandoffExtras = {
  extraAttachments?: SuperAgentResourceAttachment[];
  segments?: SuperAgentPromptSegment[];
};

function readSelectedInstantOptionId(draftCard: SuperAgentChoiceCardDraft | null): string | undefined {
  if (!draftCard?.isDirty) return undefined;
  const pickedGroup = Object.values(draftCard.selections)[0];
  return Array.isArray(pickedGroup) ? pickedGroup[0] : undefined;
}

export function resolveEligibleInstantStarterMatch(params: {
  hasChat: boolean;
  editingQueuedId: string | null;
  attachmentsCount: number;
  localMotionFilesCount: number;
  inlineMentionsCount: number;
  hasBrowserAnnotation: boolean;
  hasGameTemplate: boolean;
  selectedStarterId?: string | null;
  hasRunner: boolean;
  exampleDraft: { text: string; source: string } | null;
  text: string;
  studio: PromptStarterStudio | null;
  locale: string;
  t: Translate;
}): InstantStarterMatch | null {
  if (
    params.hasChat || params.editingQueuedId || params.attachmentsCount > 0 || params.localMotionFilesCount > 0
    || params.inlineMentionsCount > 0 || params.hasBrowserAnnotation
    || params.hasGameTemplate || params.selectedStarterId || !params.hasRunner
    || params.exampleDraft?.source !== 'suggestion'
    || params.exampleDraft.text.trim() !== params.text.trim()
  ) {
    return null;
  }
  return resolveInstantStarterMatch({ text: params.text, studio: params.studio, locale: params.locale, translateFn: params.t });
}

export function useStarterPromptViewTracking(params: {
  active: boolean;
  hasVisibleStarterPlaceholder: boolean;
  isHomeComposer: boolean;
  routeCtx: RouteTrackingCtx;
  starterStudio: PromptStarterStudio | null;
}) {
  const { active, hasVisibleStarterPlaceholder, isHomeComposer, routeCtx, starterStudio } = params;
  useEffect(() => {
    if (!active || !hasVisibleStarterPlaceholder || routeCtx.suppressed) return;
    trackV2ElementViewed(
      {
        page: isHomeComposer ? 'home' : routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'composer',
        element: 'starter_prompt',
      },
      {
        studio: routeCtx.studio === 'none' ? 'super_agent' : routeCtx.studio,
        viewKey: `composer_starter_prompt_${starterStudio ?? 'default'}`,
      },
    );
  }, [active, hasVisibleStarterPlaceholder, isHomeComposer, routeCtx.page, routeCtx.scene, routeCtx.studio, routeCtx.suppressed, starterStudio]);
}

export function trackRandomInspirationPick(params: {
  startingCanvas: boolean;
  picked: string;
  pickedIndex: number;
  starterStudio: PromptStarterStudio | null;
  activeModeId?: SuperAgentCreationModeId;
  isHomeComposer: boolean;
  routeCtx: RouteTrackingCtx;
  trackingCtx?: V2ClientEventContext;
  locale: string;
  t: Translate;
}) {
  const { picked, pickedIndex, starterStudio, activeModeId, isHomeComposer, routeCtx, locale, t } = params;
  if (routeCtx.suppressed) return;
  const studioKey = sanitizeSnakeEnum(starterStudio ?? activeModeId ?? 'agent') ?? 'agent';
  const pickedMatch = !params.startingCanvas && resolveInstantStarterMatch({ text: picked, studio: starterStudio, locale, translateFn: t });
  const pickedMeta = pickedMatch ? resolveInstantStarterTrackingMeta(pickedMatch) : null;
  const pickedOptionValue = pickedMeta?.starterId
    ?? (starterStudio === 'default' && pickedIndex >= 0
      ? DEFAULT_RANDOM_INSPIRATION_IDS[pickedIndex] ?? `${studioKey}_${pickedIndex + 1}`
      : pickedIndex >= 0
        ? `${studioKey}_${pickedIndex + 1}`
        : studioKey);
  trackV2ElementClicked(
    {
      page: isHomeComposer ? 'home' : routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'prompt_starters',
      element: 'random_inspiration',
      option_value: params.startingCanvas ? `canvas_inspiration_${pickedIndex + 1}` : pickedOptionValue,
      ...(pickedMeta?.templateId ? { template_id: pickedMeta.templateId } : {}),
      ...(pickedIndex >= 0 ? { position: pickedIndex + 1 } : {}),
    },
    params.trackingCtx ?? {
      studio: pickedMeta?.studio ?? (routeCtx.studio === 'none' ? 'super_agent' : routeCtx.studio),
      ...(pickedMeta ? { workType: pickedMeta.workType } : {}),
    },
  );
}

export function trackStarterPromptTabAccept(params: {
  startingCanvas: boolean;
  examplePrompt: string;
  hasMotionTab: boolean;
  motionTabIndex: number;
  starterPlaceholderIndex: number;
  placeholderCount: number;
  defaultMotionPrompt: boolean | null;
  showDesignLandingTabs: boolean;
  showGameLandingTabs: boolean;
  designFormat?: string;
  designScenario: DesignScenarioId;
  starterStudio: PromptStarterStudio | null;
  activeModeId?: SuperAgentCreationModeId;
  gameGenre?: GameGenre | null;
  isHomeComposer: boolean;
  routeCtx: RouteTrackingCtx;
  trackingCtx?: V2ClientEventContext;
  locale: string;
  t: Translate;
}) {
  const {
    examplePrompt,
    hasMotionTab,
    motionTabIndex,
    starterPlaceholderIndex,
    placeholderCount,
    defaultMotionPrompt,
    showDesignLandingTabs,
    showGameLandingTabs,
    designFormat,
    designScenario,
    starterStudio,
    activeModeId,
    gameGenre,
    isHomeComposer,
    routeCtx,
    locale,
    t,
  } = params;
  if (routeCtx.suppressed) return;
  const acceptedMatch = !params.startingCanvas && resolveInstantStarterMatch({ text: examplePrompt, studio: starterStudio, locale, translateFn: t });
  const acceptedMeta = acceptedMatch ? resolveInstantStarterTrackingMeta(acceptedMatch) : null;
  const fallbackAttribution = resolveStarterPromptTabAttribution({
    isHomeComposer,
    showDesignLandingTabs,
    showGameLandingTabs,
    defaultMotionPrompt: Boolean(defaultMotionPrompt),
    hasMotionTab,
    motionTabIndex,
    starterPlaceholderIndex,
    placeholderCount,
    studioId: starterStudio ?? activeModeId ?? 'agent',
    designFormat,
    designScenario,
    gameGenre,
  });
  trackV2ElementClicked(
    {
      page: isHomeComposer ? 'home' : routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'composer',
      element: 'starter_prompt',
      option_value: params.startingCanvas ? `canvas_placeholder_${fallbackAttribution.position}` : acceptedMeta?.starterId ?? fallbackAttribution.optionValue,
      ...(acceptedMeta?.templateId ? { template_id: acceptedMeta.templateId } : {}),
      position: fallbackAttribution.position,
    },
    params.trackingCtx ?? {
      studio: acceptedMeta?.studio ?? (routeCtx.studio === 'none' ? 'super_agent' : routeCtx.studio),
      ...(acceptedMeta ? { workType: acceptedMeta.workType } : {}),
    },
  );
}

export function resolveInstantSignInContext(params: {
  pickerEntryId?: string;
  pickerStudioId?: string;
  instantHandoffOverride?: InstantStarterHandoff;
  isInstantPreviewMode: boolean;
  onResolveInstantHandoff?: (input: { choiceOptionId?: string; customFollowUpText?: string }) => InstantStarterHandoff | null;
  activeChoiceCardDraft: SuperAgentChoiceCardDraft | null;
  text: string;
  gameTemplate: GameCard | null;
  activeModeId: SuperAgentCreationModeId | null;
  modeOptions: ModeComposerOptions;
  designScenarioOptionsPatch: (scenario: DesignScenarioId) => Partial<ModeComposerOptions>;
  newTrackingId: () => string;
}) {
  const {
    pickerEntryId, pickerStudioId, instantHandoffOverride, isInstantPreviewMode,
    onResolveInstantHandoff, activeChoiceCardDraft, text, gameTemplate, activeModeId,
    modeOptions, designScenarioOptionsPatch, newTrackingId,
  } = params;
  const resolvedInstantHandoff = instantHandoffOverride
    ?? (isInstantPreviewMode && onResolveInstantHandoff
      ? onResolveInstantHandoff({
          choiceOptionId: readSelectedInstantOptionId(activeChoiceCardDraft),
          customFollowUpText: text,
        })
      : null);
  const instantTracking = resolvedInstantHandoff?.tracking;
  let instantTrackingAlreadyReported = Boolean(instantHandoffOverride?.tracking);
  if (!instantTrackingAlreadyReported && instantTracking) {
    trackV2ElementClicked(
      {
        page: instantTracking.originPage,
        ...(instantTracking.originScene ? { scene: instantTracking.originScene } : {}),
        area: 'chat_action_card',
        element: 'instant_starter_customize',
        option_value: formatInstantCustomizeOptionValue(instantTracking.starterId, 'custom_followup'),
        ...(instantTracking.templateId ? { template_id: instantTracking.templateId } : {}),
        hook_id: 'onboarding_signin',
        entry_id: instantTracking.entryId,
      },
      { studio: instantTracking.studio, workType: instantTracking.workType },
    );
    instantTrackingAlreadyReported = true;
  }
  const effectiveDraftText = resolvedInstantHandoff?.prompt || text;
  const effectiveGameTemplate = resolvedInstantHandoff?.gameTemplateId
    ? (findStarterBundledGame(resolvedInstantHandoff.gameTemplateId) ?? gameTemplate)
    : gameTemplate;
  const instantTemplateAttachment = resolvedInstantHandoff
    ? buildInstantStarterTemplateAttachment(resolvedInstantHandoff)
    : null;
  const effectiveModeIdForDraft = resolvedInstantHandoff?.modeId ?? activeModeId;
  const effectiveModeOptionsForDraft =
    resolvedInstantHandoff?.projectTemplate?.kind === 'design-template'
    && resolvedInstantHandoff.projectTemplate.scenario
      ? { ...modeOptions, ...designScenarioOptionsPatch(resolvedInstantHandoff.projectTemplate.scenario) }
      : modeOptions;
  const hookId: 'model_picker_upgrade' | 'studio_generate' = pickerEntryId ? 'model_picker_upgrade' : 'studio_generate';
  const entryId = pickerEntryId ?? instantTracking?.entryId ?? newTrackingId();
  const studioId = pickerEntryId
    ? pickerStudioId
    : instantTracking?.studio ?? (effectiveModeIdForDraft === 'game' ? 'game' : undefined);
  const mediaDraft = effectiveModeIdForDraft === 'image' || effectiveModeIdForDraft === 'audio'
    || effectiveModeIdForDraft === 'motion' || effectiveModeIdForDraft === 'media'
    || (effectiveModeIdForDraft === 'design' && modeOptions.designFormat === 'image');
  const modalAttribution = (studioId || instantTracking?.templateId)
    ? { ...(studioId ? { studioId } : {}), ...(instantTracking?.templateId ? { templateId: instantTracking.templateId } : {}) }
    : undefined;
  return {
    resolvedInstantHandoff, instantTracking, instantTrackingAlreadyReported,
    effectiveDraftText, effectiveGameTemplate, instantTemplateAttachment,
    effectiveModeIdForDraft, effectiveModeOptionsForDraft,
    hookId, entryId, studioId, mediaDraft, modalAttribution,
  };
}

function trackComposerSignInClick(
  routeCtx: RouteTrackingCtx,
  { hookId, entryId, studioId }: ReturnType<typeof resolveInstantSignInContext>,
  opensModal: boolean,
) {
  trackV2ElementClicked(
    {
      page: routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'composer',
      element: opensModal ? 'open_sign_in_modal' : 'sign_in',
      hook_id: normalizeHookId(hookId),
      entry_id: entryId,
    },
    { studio: studioId ?? 'super_agent', workType: studioId === 'game' ? 'game' : 'none' },
  );
}

export async function tryRunInstantStarterSubmit<TDraft>(params: {
  hasChat: boolean;
  editingQueuedId: string | null;
  attachments: readonly SuperAgentResourceAttachment[];
  localMotionFilesCount: number;
  hasBrowserAnnotation: boolean;
  hasGameTemplate: boolean;
  selectedStarterId?: string | null;
  exampleDraft: { text: string; source: string } | null;
  snap: ComposerSnapshot;
  snapText: string;
  snapHasMentions: boolean;
  starterStudio: PromptStarterStudio | null;
  locale: string;
  t: Translate;
  isHomeComposer: boolean;
  routeCtx: RouteTrackingCtx;
  isInstantPreviewMode: boolean;
  activeChoiceCardDraft: SuperAgentChoiceCardDraft | null;
  onRunInstantStarter?: (promptText: string, match: InstantStarterMatch, origin?: InstantStarterRunOrigin) => void;
  onResolveInstantHandoff?: (input: { choiceOptionId?: string; customFollowUpText?: string }) => InstantStarterHandoff | null;
  onHandoffInstantStarter?: (handoff: InstantStarterHandoff, extras?: InstantHandoffExtras) => Promise<boolean>;
  resourceKey: (item: SuperAgentResourceAttachment) => string;
  maxTurnAttachments: number;
  captureDraft: (snap: ComposerSnapshot, atts: SuperAgentResourceAttachment[]) => TDraft;
  restoreDraft: (draft: TDraft) => void;
  clearAfterSubmit: () => void;
  markFollow: () => void;
}): Promise<boolean> {
  const {
    hasChat, editingQueuedId, attachments, localMotionFilesCount, hasBrowserAnnotation,
    hasGameTemplate, selectedStarterId, exampleDraft, snap, snapText, snapHasMentions,
    starterStudio, locale, t, isHomeComposer, routeCtx, isInstantPreviewMode,
    activeChoiceCardDraft, onRunInstantStarter, onResolveInstantHandoff, onHandoffInstantStarter,
    resourceKey, maxTurnAttachments, captureDraft, restoreDraft, clearAfterSubmit, markFollow,
  } = params;

  const matched = resolveEligibleInstantStarterMatch({
    hasChat, editingQueuedId, attachmentsCount: attachments.length, localMotionFilesCount,
    inlineMentionsCount: snap.mentions.length, hasBrowserAnnotation, hasGameTemplate,
    selectedStarterId, hasRunner: Boolean(onRunInstantStarter), exampleDraft,
    text: snapText, studio: starterStudio, locale, t,
  });
  if (matched && onRunInstantStarter) {
    const entryId = generateRandomUuid();
    const originPage = isHomeComposer ? 'home' : routeCtx.page;
    const originScene = routeCtx.scene;
    const meta = resolveInstantStarterTrackingMeta(matched);
    trackV2ElementClicked(
      {
        page: originPage,
        ...(originScene ? { scene: originScene } : {}),
        area: 'prompt_starters',
        element: 'instant_starter_send',
        option_value: meta.starterId,
        ...(meta.templateId ? { template_id: meta.templateId } : {}),
        entry_id: entryId,
      },
      { studio: meta.studio, workType: meta.workType },
    );
    clearAfterSubmit();
    markFollow();
    onRunInstantStarter(snapText.trim(), matched, { entryId, page: originPage, ...(originScene ? { scene: originScene } : {}) });
    return true;
  }

  if (isInstantPreviewMode && onResolveInstantHandoff && onHandoffInstantStarter) {
    const selectedOptionId = readSelectedInstantOptionId(activeChoiceCardDraft);
    const handoff = onResolveInstantHandoff({ choiceOptionId: selectedOptionId, customFollowUpText: snapText.trim() });
    if (handoff) {
      if (handoff.tracking) {
        trackV2ElementClicked(
          {
            page: handoff.tracking.originPage,
            ...(handoff.tracking.originScene ? { scene: handoff.tracking.originScene } : {}),
            area: 'chat_action_card',
            element: 'instant_starter_customize',
            option_value: formatInstantCustomizeOptionValue(handoff.tracking.starterId, selectedOptionId ?? 'custom_followup'),
            ...(handoff.tracking.templateId ? { template_id: handoff.tracking.templateId } : {}),
            entry_id: handoff.tracking.entryId,
          },
          { studio: handoff.tracking.studio, workType: handoff.tracking.workType },
        );
      }
      const followUpSegments = snapHasMentions ? snap.segments : undefined;
      const followUpAttachments: SuperAgentResourceAttachment[] = [...attachments];
      for (const m of snap.mentions) {
        if (!followUpAttachments.some(existing => resourceKey(existing) === resourceKey(m))) {
          followUpAttachments.push(m);
        }
      }
      const capped = followUpAttachments.slice(0, maxTurnAttachments);
      const snapshot = captureDraft({ ...snap, text: snapText }, capped);
      clearAfterSubmit();
      markFollow();
      const ok = await onHandoffInstantStarter(handoff, {
        ...(capped.length > 0 ? { extraAttachments: capped } : {}),
        ...(followUpSegments ? { segments: followUpSegments } : {}),
      });
      if (!ok) restoreDraft(snapshot);
      return true;
    }
  }
  return false;
}

export async function trySubmitInstantStarterChoiceCard(params: {
  displayChat: SuperAgentChat | null | undefined;
  selections: Record<string, string[]>;
  cloudGuest: boolean;
  attachments: readonly SuperAgentResourceAttachment[];
  onResolveInstantHandoff?: (input: { choiceOptionId?: string; customFollowUpText?: string }) => InstantStarterHandoff | null;
  onHandoffInstantStarter?: (handoff: InstantStarterHandoff, extras?: InstantHandoffExtras) => Promise<boolean>;
  startSignIn: (handoff: InstantStarterHandoff) => void;
}): Promise<{ handled: true; result: boolean } | { handled: false }> {
  const { displayChat, selections, cloudGuest, attachments, onResolveInstantHandoff, onHandoffInstantStarter, startSignIn } = params;
  if (!isInstantStarterChat(displayChat) || !onResolveInstantHandoff) return { handled: false };
  const pickedGroup = Object.values(selections)[0];
  const pickedOptionId = Array.isArray(pickedGroup) ? pickedGroup[0] : undefined;
  const instantHandoff = onResolveInstantHandoff({ choiceOptionId: pickedOptionId });
  if (!instantHandoff) return { handled: false };
  if (instantHandoff.tracking) {
    trackV2ElementClicked(
      {
        page: instantHandoff.tracking.originPage,
        ...(instantHandoff.tracking.originScene ? { scene: instantHandoff.tracking.originScene } : {}),
        area: 'chat_action_card',
        element: 'instant_starter_customize',
        option_value: formatInstantCustomizeOptionValue(instantHandoff.tracking.starterId, pickedOptionId ?? 'default'),
        ...(instantHandoff.tracking.templateId ? { template_id: instantHandoff.tracking.templateId } : {}),
        ...(cloudGuest ? { hook_id: 'onboarding_signin' as const } : {}),
        entry_id: instantHandoff.tracking.entryId,
      },
      { studio: instantHandoff.tracking.studio, workType: instantHandoff.tracking.workType },
    );
  }
  if (cloudGuest) {
    startSignIn(instantHandoff);
    return { handled: true, result: false };
  }
  if (onHandoffInstantStarter) {
    const extraAttachments = attachments.length > 0 ? [...attachments] : undefined;
    const ok = await onHandoffInstantStarter(instantHandoff, extraAttachments ? { extraAttachments } : undefined);
    return { handled: true, result: ok };
  }
  return { handled: false };
}

export type GuestDraftRestorePayload<TMotionGallery = unknown> = {
  text: string;
  example: boolean;
  gameTemplate: GameCard | null;
  attachments?: readonly SuperAgentResourceAttachment[];
  templateAttachment?: SuperAgentResourceAttachment;
  instantHandoffRestore?: boolean;
  projectStarterId?: string;
  motionGallery?: TMotionGallery;
  modeId?: SuperAgentCreationModeId | null;
  modeOptions?: ModeComposerOptions;
  appliedMoneyDefaultPortrait?: boolean;
};

export function restoreSavedGuestDraft<TMotionGallery>(
  saved: GuestDraftRestorePayload<TMotionGallery>,
  ctx: {
    isHomeComposer: boolean;
    replaceModeOptions: (next: ModeComposerOptions) => void;
    setAppliedMoneyDefaultPortrait: (v: boolean) => void;
    setActiveModeId: (id: SuperAgentCreationModeId) => void;
    updateModeOptions: (patch: Partial<ModeComposerOptions>, editedKeys?: (keyof ModeComposerOptions)[]) => void;
    clearFirstSend: () => void;
    setSelectedRemix: (picked: GameCard) => void;
    setSelectedStarter: (v: TMotionGallery | string | null) => void;
    currentAttachments: readonly SuperAgentResourceAttachment[];
    resourceKey: (item: SuperAgentResourceAttachment) => string;
    keepLatestDesignTemplate: (items: SuperAgentResourceAttachment[]) => SuperAgentResourceAttachment[];
    maxTurnAttachments: number;
    onAttachmentsChange: (items: SuperAgentResourceAttachment[]) => void;
    getGameRemixPrompt: (picked: GameCard) => string;
    fillExampleDraft: (text: string, source: 'game' | 'suggestion') => void;
    setPlainDraftText: (text: string) => void;
  },
) {
  if (saved.modeOptions) {
    ctx.replaceModeOptions({ ...DEFAULT_MODE_COMPOSER_OPTIONS, ...saved.modeOptions });
    ctx.setAppliedMoneyDefaultPortrait(saved.appliedMoneyDefaultPortrait === true);
  }
  const picked = saved.gameTemplate && !saved.gameTemplate.multiplayer ? saved.gameTemplate : null;
  const homeRemix = picked && saved.modeId === null && ctx.isHomeComposer;
  if (picked) {
    if (!homeRemix) ctx.setActiveModeId('game');
    ctx.updateModeOptions({ gameTemplate: picked }, ['gameTemplate']);
    ctx.clearFirstSend();
    ctx.setSelectedRemix(picked);
  } else if (saved.modeId) {
    ctx.setActiveModeId(saved.modeId);
    if (saved.modeId === 'motion') ctx.setSelectedStarter(saved.motionGallery ?? saved.projectStarterId ?? null);
  } else if (ctx.isHomeComposer && saved.projectStarterId) {
    ctx.setSelectedStarter(saved.projectStarterId);
  }
  if (saved.templateAttachment || saved.attachments?.length) {
    const merged = [...ctx.currentAttachments];
    const append = (item: SuperAgentResourceAttachment) => {
      if (!merged.some(existing => ctx.resourceKey(existing) === ctx.resourceKey(item))) merged.push(item);
    };
    saved.attachments?.forEach(append);
    if (saved.templateAttachment) append(saved.templateAttachment);
    ctx.onAttachmentsChange(ctx.keepLatestDesignTemplate(merged).slice(0, ctx.maxTurnAttachments));
  }
  if (saved.example) {
    ctx.fillExampleDraft(
      picked && !homeRemix ? ctx.getGameRemixPrompt(picked) : saved.text,
      (picked && !homeRemix) || saved.modeId === 'game' ? 'game' : 'suggestion',
    );
  } else if (saved.text.trim()) {
    ctx.setPlainDraftText(saved.text);
  }
}

export function prepareComposerSignIn(
  routeCtx: RouteTrackingCtx,
  signIn: ReturnType<typeof resolveInstantSignInContext>,
) {
  const { hookId, entryId, studioId, instantTrackingAlreadyReported, mediaDraft } = signIn;
  const picker = hookId === 'model_picker_upgrade';
  const preferPopup = picker || mediaDraft;
  const useHost = preferPopup || hasEntitlementModalListeners();
  const embedded = useHost && usesEmbeddedGuestSignIn();
  const report = !picker && !instantTrackingAlreadyReported;
  if (report) {
    sendMotionReport('ui_click', {
      page_name: 'creative_studio', area: studioId ? 'game_composer' : 'asset_create',
      element: 'sign_in', hook_id: hookId, entry_id: entryId, ...(studioId ? { studio_id: studioId } : {}),
    });
    if (!embedded) trackComposerSignInClick(routeCtx, signIn, false);
  }
  return {
    useHost,
    options: embedded && report ? { onSignInStart: (modal: boolean) => trackComposerSignInClick(routeCtx, signIn, modal) } : undefined,
    request: { preferPopup, signInClickTracked: picker || (!embedded && report) },
  };
}

export function buildInstantSignInDraftSnapshot(params: {
  signInCtx: ReturnType<typeof resolveInstantSignInContext>;
  attachments?: GuestSendDraftBuildInput['attachments'];
  projectStarterId?: string;
  motionGallery?: GuestSendDraftBuildInput['motionGallery'];
  motionSelection?: GuestSendDraftBuildInput['motionSelection'];
  appliedMoneyDefaultPortrait: boolean;
  cloneUrl: string;
  shouldAutoSend: boolean;
  buildFallbackSnapshot: (options?: { autoSend?: boolean; idempotencyKey?: string }) => ReturnType<typeof buildGuestSendDraftSnapshot>;
}) {
  const { signInCtx, attachments, projectStarterId, motionGallery, appliedMoneyDefaultPortrait, cloneUrl, shouldAutoSend, buildFallbackSnapshot } = params;
  const { resolvedInstantHandoff, effectiveDraftText, effectiveGameTemplate, instantTemplateAttachment, effectiveModeIdForDraft, effectiveModeOptionsForDraft, entryId } = signInCtx;
  if (!resolvedInstantHandoff) {
    return buildFallbackSnapshot({ autoSend: shouldAutoSend, idempotencyKey: entryId });
  }
  return buildGuestSendDraftSnapshot({
    text: effectiveDraftText,
    attachments,
    example: false,
    gameTemplate: effectiveGameTemplate,
    templateAttachment: instantTemplateAttachment ?? undefined,
    instantHandoffRestore: true,
    hiddenInstructions: resolvedInstantHandoff.contextInstructions,
    supportsChoiceCard: resolvedInstantHandoff.supportsChoiceCard,
    projectStarterId,
    motionGallery,
    motionSelection: params.motionSelection,
    modeId: effectiveModeIdForDraft,
    modeOptions: effectiveModeOptionsForDraft,
    appliedMoneyDefaultPortrait,
    cloneUrl,
    idempotencyKey: entryId,
  });
}
