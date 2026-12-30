import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  SuperAgentArtifact,
  SuperAgentChat,
  SuperAgentContextTag,
  SuperAgentPromptSegment,
  SuperAgentResourceAttachment,
} from '../../../shared/super-agent';
import { generateRandomUuid } from '../../../tracking/v2/contract.ts';
import type { V2Page, V2PageScene } from '../../../tracking/v2/enums.ts';
import type { Translate } from '../i18n/messages';
import type { GameCard } from '../../../shared/game-contract';
import { gameRemixIntent } from '../motion/game/gameRemixIntent';
import { ORIGINAL_SKIN_ID, hydrateGameCopyFromServer, recordGameCopy } from '../motion/game/gameSkins';
import { localizedGameTitle, toGameArtifact, toGameResourceAttachment } from '../motion/game/gameSuperAgent';
import { findStarterBundledGame } from '../motion/game/starterBundledGames';
import { getV2ActivePageContext, trackV2ElementViewed } from '../motion/trackingV2';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import type { SuperAgentCreationModeId } from './ModeResourceShowcase';
import {
  buildInstantStarterArtifact,
  buildInstantStarterChatSnapshot,
  buildInstantStarterTemplateAttachment,
  resolveInstantStarterHandoff,
  resolveInstantStarterTrackingMeta,
  type InstantStarterHandoff,
  type InstantStarterMatch,
  type InstantStarterRunOrigin,
} from './instantStarterPool';

export type InstantPreviewState = {
  match: InstantStarterMatch;
  chat: SuperAgentChat;
  variantIndex: number;
  entryId: string;
  originPage: V2Page;
  originScene?: V2PageScene;
};

type InstantSendFn = (
  text: string,
  meta?: {
    segments?: SuperAgentPromptSegment[];
    contextTags?: SuperAgentContextTag[];
    mode?: SuperAgentCreationModeId;
    overrideAttachments?: SuperAgentResourceAttachment[];
    initialArtifact?: Partial<SuperAgentArtifact>;
    hiddenInstructions?: string;
    interactionTrack?: 'direct' | 'creative-align';
    supportsChoiceCard?: boolean;
  },
) => Promise<boolean>;

export function useInstantStarterPreview(params: {
  locale: string;
  t: Translate;
  cloudGuest: boolean;
  homeVisit?: number;
  requestedMode: SuperAgentCreationModeId | null;
  chatId: string | null;
  activeChat: SuperAgentChat | null;
  handleSendRef: { readonly current: InstantSendFn | null };
  setOpenTabIds: React.Dispatch<React.SetStateAction<string[]>>;
  setActiveTabId: React.Dispatch<React.SetStateAction<string>>;
  newViewerTabId: string;
  setViewerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setViewerExpanded: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const {
    locale,
    t,
    cloudGuest,
    homeVisit,
    requestedMode,
    chatId,
    activeChat,
    handleSendRef,
    setOpenTabIds,
    setActiveTabId,
    newViewerTabId,
    setViewerOpen,
    setViewerExpanded,
  } = params;

  const [instantPreview, setInstantPreview] = useState<InstantPreviewState | null>(null);
  const instantPreviewRef = useRef(instantPreview);
  instantPreviewRef.current = instantPreview;
  const instantTimersRef = useRef<number[]>([]);
  const instantVariantCounterRef = useRef(0);
  const gameRemixRef = useRef<{ templateId: string; requestId: string; intent: ReturnType<typeof gameRemixIntent> } | null>(null);

  const clearInstantPreviewTimers = useCallback(() => {
    for (const id of instantTimersRef.current) window.clearTimeout(id);
    instantTimersRef.current = [];
  }, []);

  const clearInstantPreview = useCallback(() => {
    clearInstantPreviewTimers();
    setInstantPreview(prev => {
      if (prev) {
        const artifactIds = new Set(prev.chat.artifacts.map(item => item.id));
        if (artifactIds.size > 0) {
          setOpenTabIds(tabs => tabs.filter(id => !artifactIds.has(id)));
          setActiveTabId(current => (artifactIds.has(current) ? newViewerTabId : current));
          setViewerOpen(false);
          setViewerExpanded(false);
        }
      }
      return null;
    });
  }, [clearInstantPreviewTimers, newViewerTabId, setActiveTabId, setOpenTabIds, setViewerExpanded, setViewerOpen]);

  const prevHomeVisitRef = useRef(homeVisit);
  useEffect(() => {
    if (prevHomeVisitRef.current === homeVisit) return;
    prevHomeVisitRef.current = homeVisit;
    gameRemixRef.current = null;
    clearInstantPreview();
  }, [homeVisit, clearInstantPreview]);
  const prevGuestRef = useRef(cloudGuest);
  useEffect(() => {
    const changed = prevGuestRef.current !== cloudGuest;
    prevGuestRef.current = cloudGuest;
    if (changed && !cloudGuest) clearInstantPreview();
  }, [cloudGuest, clearInstantPreview]);
  const prevRequestedModeRef = useRef(requestedMode);
  useEffect(() => {
    if (prevRequestedModeRef.current === requestedMode) return;
    prevRequestedModeRef.current = requestedMode;
    clearInstantPreview();
  }, [requestedMode, clearInstantPreview]);
  useEffect(() => () => clearInstantPreviewTimers(), [clearInstantPreviewTimers]);
  useEffect(() => {
    if (chatId || activeChat) clearInstantPreview();
  }, [chatId, activeChat, clearInstantPreview]);

  const handleRunInstantStarter = useCallback((promptText: string, match: InstantStarterMatch, origin?: InstantStarterRunOrigin) => {
    clearInstantPreviewTimers();
    const now = Date.now();
    const isZh = locale.toLowerCase().startsWith('zh');
    const variantIndex = instantVariantCounterRef.current;
    instantVariantCounterRef.current += 1;
    const activeCtx = getV2ActivePageContext();
    const entryId = origin?.entryId ?? generateRandomUuid();
    const originPage: V2Page = origin?.page ?? activeCtx?.page ?? 'chat';
    const originScene: V2PageScene | undefined = origin?.scene ?? activeCtx?.scene;
    const trackingMeta = resolveInstantStarterTrackingMeta(match);
    const artifact = buildInstantStarterArtifact(match, isZh, now, t);

    const loadingChat = buildInstantStarterChatSnapshot({
      promptText, match, phase: 'loading', locale, translateFn: t, isGuest: cloudGuest, variantIndex, now, artifact: null,
    });
    setInstantPreview({ match, chat: loadingChat, variantIndex, entryId, originPage, originScene });

    const readyTimer = window.setTimeout(() => {
      const readyChat = buildInstantStarterChatSnapshot({
        promptText, match, phase: 'ready', locale, translateFn: t, isGuest: cloudGuest, variantIndex, now, artifact,
      });
      setInstantPreview({ match, chat: readyChat, variantIndex, entryId, originPage, originScene });
      trackV2ElementViewed(
        {
          page: originPage,
          ...(originScene ? { scene: originScene } : {}),
          area: 'chat_action_card',
          element: 'instant_starter_preview',
          ...(trackingMeta.templateId ? { template_id: trackingMeta.templateId } : {}),
          ...(cloudGuest ? { hook_id: 'onboarding_signin' as const } : {}),
          entry_id: entryId,
        },
        {
          studio: trackingMeta.studio,
          workType: trackingMeta.workType,
          viewKey: `instant_starter_preview_${trackingMeta.starterId}_${entryId}`,
        },
      );
      if (artifact) {
        setOpenTabIds(prev => (prev.includes(artifact.id) ? prev : [...prev, artifact.id]));
        setActiveTabId(artifact.id);
        setViewerOpen(true);
        setViewerExpanded(false);
      }
    }, match.layer === 'A' ? 360 : 520);
    instantTimersRef.current.push(readyTimer);
  }, [clearInstantPreviewTimers, cloudGuest, locale, setActiveTabId, setOpenTabIds, setViewerExpanded, setViewerOpen, t]);

  const handleResolveInstantHandoff = useCallback((input: { choiceOptionId?: string; customFollowUpText?: string }) => {
    const current = instantPreviewRef.current;
    if (!current) return null;
    const handoff = resolveInstantStarterHandoff({
      match: current.match,
      isZh: locale.toLowerCase().startsWith('zh'),
      translateFn: t,
      choiceOptionId: input.choiceOptionId,
      customFollowUpText: input.customFollowUpText,
      variantIndex: current.variantIndex,
    });
    return {
      ...handoff,
      tracking: {
        ...resolveInstantStarterTrackingMeta(current.match),
        entryId: current.entryId,
        originPage: current.originPage,
        ...(current.originScene ? { originScene: current.originScene } : {}),
      },
    };
  }, [locale, t]);

  const handleHandoffInstantStarter = useCallback(async (
    handoff: InstantStarterHandoff,
    extras?: {
      extraAttachments?: SuperAgentResourceAttachment[];
      segments?: SuperAgentPromptSegment[];
    },
  ): Promise<boolean> => {
    const bundledGame = handoff.gameTemplateId ? findStarterBundledGame(handoff.gameTemplateId) : undefined;
    let copiedGame: GameCard | undefined;
    if (bundledGame) {
      if (gameRemixRef.current?.templateId !== bundledGame.id) {
        const requestId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `instant-remix-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        gameRemixRef.current = { templateId: bundledGame.id, requestId, intent: gameRemixIntent(bundledGame) };
      }
      try {
        const { intent, requestId } = gameRemixRef.current;
        const { rememberInstruction } = await import('../motion/game/gameCatalogRuntime');
        const created = await intent.copy({ ready: true, requestId });
        rememberInstruction(created.game.id, created.agentInstruction);
        if (!getCachedCloudDisklessMode()) {
          if (created.game.remixState) hydrateGameCopyFromServer(created.game);
          else recordGameCopy(created.game.id, { templateId: bundledGame.id, skinId: ORIGINAL_SKIN_ID, params: {} });
        }
        copiedGame = created.game;
      } catch (error) {
        // fail-open: keep instant preview intact and restore composer draft on caller retry
        console.warn('[useInstantStarterPreview] Game remix copy failed:', error);
        return false;
      }
    }
    clearInstantPreview();
    const templateAtt = buildInstantStarterTemplateAttachment(handoff);
    const gameTitle = copiedGame ? localizedGameTitle(copiedGame, locale) : '';
    const gameAtt = copiedGame ? toGameResourceAttachment(copiedGame, gameTitle) : null;
    const initialArtifact = copiedGame ? toGameArtifact(copiedGame, gameTitle) : undefined;
    const contextTags: SuperAgentContextTag[] | undefined = copiedGame
      ? [{ kind: 'param', optionKey: 'gameTemplate', source: 'explicit', label: `${t('Remix', undefined, 'game')} · ${gameTitle}` }]
      : undefined;
    const mergedAttachments: SuperAgentResourceAttachment[] = [];
    const seen = new Set<string>();
    for (const item of [templateAtt, gameAtt, ...(extras?.extraAttachments ?? [])]) {
      if (!item) continue;
      const key = `${item.kind}:${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      mergedAttachments.push(item);
    }
    const send = handleSendRef.current;
    if (!send) return false;
    return send(handoff.prompt, {
      ...(handoff.modeId ? { mode: handoff.modeId } : {}),
      ...(handoff.contextInstructions ? { hiddenInstructions: handoff.contextInstructions } : {}),
      ...(extras?.segments?.length ? { segments: extras.segments } : {}),
      ...(mergedAttachments.length > 0 ? { overrideAttachments: mergedAttachments } : {}),
      ...(contextTags ? { contextTags } : {}),
      ...(initialArtifact ? { initialArtifact } : {}),
      interactionTrack: handoff.supportsChoiceCard ? 'creative-align' : 'direct',
      supportsChoiceCard: handoff.supportsChoiceCard ?? false,
    });
  }, [clearInstantPreview, handleSendRef, locale, t]);

  return {
    instantPreview,
    clearInstantPreview,
    streamProps: {
      onRunInstantStarter: handleRunInstantStarter,
      onResolveInstantHandoff: handleResolveInstantHandoff,
      onHandoffInstantStarter: handleHandoffInstantStarter,
    },
  };
}
