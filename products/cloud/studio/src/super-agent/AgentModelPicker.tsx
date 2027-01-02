import { Button } from 'open-design-ui/button';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { activeSignupGrant } from '../../../shared/signup-grant';
import { PILOT_RUNTIME_ID, type AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import { useExternalAgentSetupAvailable } from '../utils/cloudFeatures';
import { agentSupportsOpenMotionTools, type AgentModel, type LocalAgent } from '../../../shared/local-agents';
import type { SuperAgentEngine } from '../../../shared/super-agent';
import { Popover } from '../components/ui/Popover';
import { Skeleton } from '../components/ui/Skeleton';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { formatReasoningLabel, matchSupportedReasoning, resolveReasoningForModel } from './agentModelReasoning';
import { LockedChatModels } from './LockedChatModels';
import { chatModelPreviews, matchesChatModel } from './chatModelPreviews';
import './chatModelPreviews.css';
import { useCloudModelGate } from './useCloudModelGate';
import { useCloudPickerReturns } from '../motion/useAgentRuntimes';
import { useAccountSummary } from '../motion/AccountSettings';
import { newCampaignEntryId, pricingLinkTargetProps, productCampaignSource, useBlackFridayActive } from '../motion/campaignAttribution';
import { markExternalCheckoutPending, useCloudWebMode } from '../motion/entitlementModalBus';
import { useCheckoutReturnRefresh } from '../motion/entitlementAttribution';
import { pickerPricingHref } from './pickerPricingHref';
import { routeUpgradeClick } from '../motion/upgradeRouting';
import { isUltraPlanTier } from '../motion/yearEndFlagships';
import { resolveWorkspaceBillingNotice } from '../motion/monetization/monetizationGateBus';
import type { HostedSubscriptionAccount } from '../motion/accountOffer';
import { ModelPickerSearch, ModelPickerYearEndBar } from '../motion/ModelPickerMenu';
import { ModelAvatar, ProviderAvatar } from '../motion/settingsPrimitives';
import type { AgentSelection } from './ConversationStream';
import { RiArrowDownSLine, RiArrowRightUpLine, RiBookmarkFill, RiBookmarkLine, RiCheckLine, RiCloudLine, RiComputerLine, RiFlashlightFill, RiInformationFill, RiLink, RiLoader4Line, RiPlugLine, RiRefreshLine, RiRobotLine, RiSparklingFill } from 'open-design-ui/icons';

export type EngineChoice = {
  id: SuperAgentEngine;
  label: string;
  agent: LocalAgent | undefined;
  ready: boolean;
};

type FavoriteModelEntry = {
  engine: SuperAgentEngine;
  model: string;
};

type AgentMemoryEntry = {
  model: string;
  reasoning: string;
};

const FAVORITES_STORAGE_KEY = 'om.superAgent.favoriteModels.v1';
const AGENT_MEMORY_STORAGE_KEY = 'om.superAgent.agentMemory.v1';
const FAVORITES_TAB_ID = '__favorites__';

export { formatReasoningLabel, matchSupportedReasoning, resolveReasoningForModel } from './agentModelReasoning';

function readFavoriteModels(): FavoriteModelEntry[] {
  try {
    const raw = readStorage('local', FAVORITES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is FavoriteModelEntry => Boolean(item && typeof item.engine === 'string' && typeof item.model === 'string'))
      .slice(0, 40);
  } catch {
    return [];
  }
}

function writeFavoriteModels(items: FavoriteModelEntry[]): void {
  try {
    writeStorage('local', FAVORITES_STORAGE_KEY, JSON.stringify(items.slice(0, 40)));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

function readAgentMemory(): Record<string, AgentMemoryEntry> {
  try {
    const raw = readStorage('local', AGENT_MEMORY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, AgentMemoryEntry>;
  } catch {
    return {};
  }
}

function writeAgentMemory(map: Record<string, AgentMemoryEntry>): void {
  try {
    writeStorage('local', AGENT_MEMORY_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

function favoriteKey(engine: string, model: string): string {
  return `${engine}\0${model}`;
}

export function AgentModelPicker({
  studioId = 'super_agent',
  open,
  onOpenChange,
  disabled,
  selection,
  activeAgent,
  activeRuntime,
  runtimes,
  runtimeOnline,
  runtimesLoading = false,
  onRefreshRuntimes,
  engineChoices,
  onGuestPick,
  noRunnableAgent = false,
  browsingEngine,
  inspectingEngine,
  onBrowseEngine,
  onChangeSelection,
  onOpenRuntimeSettings,
  onOpenAgentSettings,
  modelLocked,
  mediaToolsExpected = true,
  compact = false,
  side = 'top',
}: {
  studioId?: 'super_agent' | 'game' | 'motion' | 'design' | 'odi' | 'tv';
  open: boolean;
  onOpenChange: (next: boolean) => void;
  disabled?: boolean;
  /** The conversation already runs on its model; a new conversation is needed to change it. */
  modelLocked?: boolean;
  selection: AgentSelection;
  activeAgent: LocalAgent | undefined;
  activeRuntime: AgentRuntimeInfo | undefined;
  runtimes?: AgentRuntimeInfo[];
  runtimeOnline: boolean;
  runtimesLoading?: boolean;
  onRefreshRuntimes?: () => void;
  engineChoices: EngineChoice[];
  onGuestPick?: (entryId: string) => void;
  /** Nothing can run here: show a neutral placeholder instead of an uninstalled Agent. */
  noRunnableAgent?: boolean;
  browsingEngine: SuperAgentEngine;
  inspectingEngine: SuperAgentEngine | null;
  onBrowseEngine: (engine: SuperAgentEngine) => void;
  onChangeSelection: (next: AgentSelection) => void;
  onOpenRuntimeSettings?: () => void;
  onOpenAgentSettings: () => void;
  /** False when the current conversation runs without media tools (for example coding mode). */
  mediaToolsExpected?: boolean;
  compact?: boolean;
  side?: 'top' | 'bottom';
}) {
  const { locale, t } = useI18n();
  useCloudPickerReturns(open && activeRuntime?.id === PILOT_RUNTIME_ID);
  const campaign = useBlackFridayActive();
  const { account, error: accountError } = useAccountSummary({ eager: open });
  const trial = activeRuntime?.id === PILOT_RUNTIME_ID && !onGuestPick && !accountError
    && account?.state === 'signed-in' && !account.billingUnavailable
    ? activeSignupGrant(account.signupGrantUsage) : undefined;
  // Pilot uses the public model name after the provider prefix. The grant's publicModelId is opaque.
  const trialModels = new Set(trial?.models.filter(rule => rule.requestKind === 'chat_completions').map(rule => rule.modelId));
  const cloudWeb = useCloudWebMode();
  const isUltra = account?.state === 'signed-in' && !account.billingUnavailable && isUltraPlanTier(account.plan);
  const isTeamNonOwner = resolveWorkspaceBillingNotice(account as HostedSubscriptionAccount | null).isTeamNonOwner;
  const [campaignEntryId, setCampaignEntryId] = useState(newCampaignEntryId);
  const [activeTab, setActiveTab] = useState<string>(() => browsingEngine);
  const [search, setSearch] = useState('');
  const [favorites, setFavorites] = useState<FavoriteModelEntry[]>(() => readFavoriteModels());
  const [agentMemory, setAgentMemory] = useState<Record<string, AgentMemoryEntry>>(() => readAgentMemory());
  const searchInputRef = useRef<HTMLInputElement>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setActiveTab(selection.engine || browsingEngine);
      setSearch('');
    }
    // The Year-End bar unmounts with the popover, so each opening is a new exposure: give the next one its own entry.
    if (!open && wasOpenRef.current) setCampaignEntryId(newCampaignEntryId());
    wasOpenRef.current = open;
  }, [open, selection.engine, browsingEngine]);

  const favoriteSet = useMemo(
    () => new Set(favorites.map(item => favoriteKey(item.engine, item.model))),
    [favorites],
  );

  const selectedModelMeta = activeAgent?.models.find(m => m.id === selection.model);
  const selectedModelReasoning = selectedModelMeta?.reasoning ?? [];
  const explicitReasoning = selection.reasoning && selection.reasoning !== 'default'
    ? selection.reasoning
    : null;
  const activeReasoningMatched = selectedModelMeta
    ? matchSupportedReasoning(selectedModelReasoning, selection.reasoning)
    : explicitReasoning;

  // The cloud offers one runtime with one Agent, so only its models are shown (OPEND-5964).
  const externalAgentSetup = useExternalAgentSetupAvailable();
  const cloud = activeRuntime?.id === PILOT_RUNTIME_ID || !externalAgentSetup;
  const { openGate, trackGate } = useCloudModelGate({
    studioId, onGuestPick, onOpenChange, onRefreshRuntimes, emptyModelGrant: activeRuntime?.emptyModelGrant,
    locale, account, cloudWeb,
  });
  const locked = activeRuntime?.id === PILOT_RUNTIME_ID ? chatModelPreviews(activeAgent) : [];
  const emptyGrant = activeRuntime?.emptyModelGrant && !locked.length;
  const cloudHasResolvedModel = Boolean(selectedModelMeta || (selection.model && selection.model !== 'default'));
  const activeProviderRef = { id: activeAgent?.icon ?? (cloud ? 'cloud' : selection.engine), custom: false };
  const triggerPrimaryLabel = selectedModelMeta?.label
    ?? (selection.model !== 'default'
      ? selection.model
      : cloud
        ? (runtimesLoading ? t('Loading cloud models…') : t('Cloud models'))
        : (activeAgent?.label ?? selection.engine));
  const triggerSecondaryLabel = activeReasoningMatched
    ? formatReasoningLabel(activeReasoningMatched, t)
    : cloud
      ? null
      : selection.model !== 'default'
      ? (activeAgent?.label ?? selection.engine)
      : t('Default');
  const engineLabel = activeAgent?.label ?? selection.engine;
  const triggerSecondaryTone = activeReasoningMatched ? 'reasoning' : selection.engine;

  const currentRuntimePatch = activeRuntime
    ? { runtimeId: activeRuntime.id }
    : selection.runtimeId
      ? { runtimeId: selection.runtimeId }
      : {};

  const persistChoiceMemory = (engine: SuperAgentEngine, model: string, reasoning: string) => {
    setAgentMemory(prev => {
      const next = { ...prev, [engine]: { model, reasoning } };
      writeAgentMemory(next);
      return next;
    });
  };

  const toggleFavorite = (engine: SuperAgentEngine, model: string) => {
    setFavorites(prev => {
      const key = favoriteKey(engine, model);
      const exists = prev.some(item => favoriteKey(item.engine, item.model) === key);
      const next = exists
        ? prev.filter(item => favoriteKey(item.engine, item.model) !== key)
        : [{ engine, model }, ...prev].slice(0, 40);
      writeFavoriteModels(next);
      return next;
    });
  };

  const selectModel = (
    choice: EngineChoice,
    model: AgentModel | null,
    options?: { closeWhenNoReasoning?: boolean },
  ) => {
    const preview = locked.find(row => row.id === model?.id);
    if (preview || (onGuestPick && cloud)) return openGate(preview?.minPlan);
    const modelId = model ? model.id : 'default';
    const isSameModel = selection.engine === choice.id && selection.model === modelId;
    const remembered = agentMemory[choice.id];
    const nextReasoning = model
      ? resolveReasoningForModel(
          model,
          selection.reasoning,
          remembered?.model === model.id ? remembered.reasoning : remembered?.reasoning,
        )
      : 'default';

    onChangeSelection({
      ...currentRuntimePatch,
      engine: choice.id,
      model: modelId,
      reasoning: nextReasoning,
    });
    persistChoiceMemory(choice.id, modelId, nextReasoning);

    const hasReasoning = Boolean(model?.reasoning?.length);
    if (isSameModel || (!hasReasoning && options?.closeWhenNoReasoning !== false)) {
      onOpenChange(false);
    }
  };

  // Engines without OpenMotion tools never reach the sign-in / upgrade cards, so offer the
  // closest ready engine that does (Codex first, then Claude Code, then OpenCode, then any ACP Agent).
  const mediaReadyChoice = useMemo(() => {
    const preferred = ['codex', 'claude', 'opencode'];
    const ready = engineChoices.filter(item => item.ready && agentSupportsOpenMotionTools(item.agent ?? { id: item.id }));
    return preferred.map(id => ready.find(item => item.id === id)).find(Boolean) ?? ready[0];
  }, [engineChoices]);

  const selectThinkingLevel = (engine: SuperAgentEngine, modelId: string, level: string) => {
    onChangeSelection({
      ...currentRuntimePatch,
      engine,
      model: modelId,
      reasoning: level,
    });
    persistChoiceMemory(engine, modelId, level);
    onOpenChange(false);
  };

  const isFavoritesTab = activeTab === FAVORITES_TAB_ID;
  const activeRailChoice = !isFavoritesTab
    ? engineChoices.find(item => item.id === activeTab) ?? engineChoices.find(item => item.id === browsingEngine) ?? engineChoices[0]
    : undefined;
  const currentEngineChoice = engineChoices.find(item => item.id === selection.engine);

  const query = search.trim().toLowerCase();
  const previews = activeRailChoice?.ready ? locked.filter(model => matchesChatModel(model, query)) : [];
  const footerPlan = previews[0]?.minPlan;
  const mixedPlans = !onGuestPick && previews.some(model => model.minPlan !== footerPlan);
  const showYearEnd = campaign && !emptyGrant && !locked.length && !query && runtimeOnline && activeRailChoice?.ready;
  const markMixedPlanCheckoutReturn = useCheckoutReturnRefresh('creative_studio', 'model_picker_upgrade', { studioId, modality: 'all' }, { enabled: mixedPlans && !isUltra && !isTeamNonOwner && !cloudWeb });
  const canBookmarkCurrent = Boolean(!query && currentEngineChoice?.ready && selectedModelMeta);

  // Favorites / Cross-agent model entries when viewing Favorites tab
  const favoriteRows = useMemo(() => {
    if (!isFavoritesTab) return [];
    const byEngine = new Map(engineChoices.map(c => [c.id, c]));
    if (query) {
      const matches: Array<{ choice: EngineChoice; model: AgentModel }> = [];
      for (const choice of engineChoices) {
        if (!choice.ready) continue;
        for (const model of choice.agent?.models ?? []) {
          if (
            model.label.toLowerCase().includes(query)
            || model.id.toLowerCase().includes(query)
            || choice.label.toLowerCase().includes(query)
          ) {
            matches.push({ choice, model });
          }
        }
      }
      return matches;
    }
    const saved: Array<{ choice: EngineChoice; model: AgentModel }> = [];
    for (const fav of favorites) {
      const choice = byEngine.get(fav.engine);
      if (!choice?.ready) continue;
      const found = choice.agent?.models.find(m => m.id === fav.model);
      if (found) saved.push({ choice, model: found });
    }
    return saved;
  }, [isFavoritesTab, engineChoices, favorites, query]);

  // Right-hand Thinking Level target: always bound to the active selected model when it supports reasoning
  const thinkingTarget = useMemo<{
    engine: SuperAgentEngine;
    model: AgentModel;
    levels: string[];
    activeLevel: string;
  } | null>(() => {
    if (selectedModelMeta?.reasoning?.length) {
      return {
        engine: selection.engine,
        model: selectedModelMeta,
        levels: selectedModelMeta.reasoning,
        activeLevel: activeReasoningMatched ?? 'default',
      };
    }
    return null;
  }, [selectedModelMeta, selection.engine, activeReasoningMatched]);

  const hasThinkingColumn = Boolean(thinkingTarget);
  const compactTrigger = compact && !noRunnableAgent;
  const ready = runtimeOnline && !activeRuntime?.emptyModelGrant && currentEngineChoice?.ready;
  const triggerTitle = modelLocked ? t('Start a new conversation to use another model')
    : cloud ? triggerPrimaryLabel : noRunnableAgent ? t('Connect Agent') : [
    engineLabel,
    compactTrigger && triggerPrimaryLabel === engineLabel ? t('Default') : triggerPrimaryLabel,
    activeReasoningMatched && formatReasoningLabel(activeReasoningMatched, t),
    compactTrigger && activeRuntime && activeRuntime.kind !== 'local-direct' && t(activeRuntime.name),
  ].filter(Boolean).join(' · ');

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      side={side}
      align={compactTrigger ? 'end' : 'start'}
      initialFocus={false}
      aria-label={t('Agent & model')}
      className="om-sa-model-popover"
      trigger={
        <Button
          variant="plain"
          type="button"
          className="om-sa-model-trigger"
          disabled={disabled || modelLocked}
          title={triggerTitle}
          aria-label={compactTrigger ? `${t('Agent & model')} · ${triggerTitle} · ${ready ? t('Available') : t('Unavailable')}` : undefined}
          data-compact={compactTrigger || undefined}
          data-unavailable={noRunnableAgent || undefined}
        >
          {compactTrigger && <span className="om-sa-status-dot" data-ready={ready || undefined} aria-hidden="true" />}
          {noRunnableAgent ? (
            <span className="om-sa-model-avatar" aria-hidden="true"><RiPlugLine size={14} /></span>
          ) : cloud && !cloudHasResolvedModel ? (
            <span className="om-sa-model-avatar" data-engine={selection.engine} aria-hidden="true">
              {runtimesLoading ? <RiLoader4Line size={14} className={runtimesLoading ? 'om-sa-spin' : undefined} /> : <RiCloudLine size={14} className={runtimesLoading ? 'om-sa-spin' : undefined} />}
            </span>
          ) : <span className="om-sa-model-avatar" data-engine={selection.engine} aria-hidden="true">
            {selection.model !== 'default' ? (
              <ModelAvatar name={triggerPrimaryLabel} modelId={selection.model} provider={activeProviderRef} preferMark />
            ) : (
              <ProviderAvatar name={activeAgent?.label ?? selection.engine} provider={activeProviderRef} preferMark />
            )}
          </span>}
          <span className="om-sa-model-trigger-name">{noRunnableAgent ? t('Connect Agent') : triggerPrimaryLabel}</span>
          {!compactTrigger && !noRunnableAgent && triggerSecondaryLabel && (
            <span className="om-sa-model-trigger-sub" data-tone={triggerSecondaryTone}>
              {triggerSecondaryLabel}
            </span>
          )}
          {!compactTrigger && activeRuntime && activeRuntime.kind !== 'local-direct' && !cloud && (
            <span className="om-sa-runtime-chip">
              {activeRuntime.kind === 'local-bridge' ? <RiLink size={11} /> : <RiPlugLine size={11} />}
              <span>{t(activeRuntime.name)}</span>
            </span>
          )}
          {!compactTrigger && <RiArrowDownSLine size={15} />}
        </Button>
      }
    >
      <div className="om-sa-model-menu" data-has-thinking={hasThinkingColumn || undefined}>
        {!cloud && runtimes && (runtimes.length > 1 || (activeRuntime && activeRuntime.kind !== 'local-direct')) && (
          <div className="om-sa-runtime-pills" role="group" aria-label={t('Execution runtime')}>
            {runtimes.map(rt => {
              const isRtActive = activeRuntime?.id === rt.id;
              const icon = rt.kind === 'local-bridge' ? 'link' : rt.kind === 'remote-service' ? 'plug-line' : 'computer-line';
              return (
                <Button
                  key={rt.id}
                  variant="plain"
                  type="button"
                  className="om-sa-runtime-pill"
                  aria-pressed={isRtActive}
                  data-active={isRtActive || undefined}
                  disabled={rt.status === 'disabled'}
                  onClick={() => {
                    const nextEngine = rt.runnableAgentIds.includes(selection.engine)
                      ? selection.engine
                      : rt.runnableAgentIds[0] ?? rt.agents[0]?.id ?? selection.engine;
                    onBrowseEngine(nextEngine);
                    setActiveTab(nextEngine);
                    onChangeSelection({
                      runtimeId: rt.id,
                      engine: nextEngine,
                      model: 'default',
                      reasoning: 'default',
                    });
                  }}
                >
                  <RemixIcon name={icon} size={13} />
                  <span>{t(rt.name)}</span>
                  <span
                    className="om-sa-runtime-pill-dot"
                    data-online={rt.status === 'online' || undefined}
                    aria-hidden="true"
                  />
                </Button>
              );
            })}
          </div>
        )}

        <div className="om-sa-model-grid" data-has-thinking={hasThinkingColumn || undefined} data-single-agent={cloud || undefined}>
          {/* Left rail: Favorites + Installed Agents */}
          {!cloud && (
            <Tabs
              variant="text"
              size="mini"
              orientation="vertical"
              value={isFavoritesTab ? FAVORITES_TAB_ID : (activeRailChoice?.id ?? activeTab)}
              onValueChange={next => {
                const nextId = String(next);
                setActiveTab(nextId);
                setSearch('');
                if (nextId !== FAVORITES_TAB_ID) {
                  onBrowseEngine(nextId as SuperAgentEngine);
                }
              }}
              className="contents"
            >
              <TabsList className="om-sa-model-rail" aria-label={t('Local Agent')} activateOnFocus={false}>
                <TabsTrigger
                  value={FAVORITES_TAB_ID}
                  aria-label={t('Favorites')}
                  title={t('Favorites')}
                  data-active={isFavoritesTab || undefined}
                  className="om-sa-model-rail-btn"
                  onClick={isFavoritesTab ? () => setSearch('') : undefined}
                >
                  {isFavoritesTab ? <RiBookmarkFill size={16} /> : <RiBookmarkLine size={16} />}
                </TabsTrigger>

                <span className="om-sa-model-rail-sep" aria-hidden="true" />

                {engineChoices.map(choice => {
                  const isTabActive = !isFavoritesTab && activeRailChoice?.id === choice.id;
                  const isCurrentEngine = selection.engine === choice.id;
                  const statusHint = choice.ready
                    ? !mediaToolsExpected || agentSupportsOpenMotionTools(choice.agent ?? { id: choice.id })
                      ? choice.label
                      : `${choice.label} · ${t('Can’t generate AI media')}`
                    : `${choice.label} · ${
                        !runtimeOnline
                          ? t('Runtime offline')
                          : !choice.agent?.installed
                            ? t('Not installed')
                            : t('Sign-in required')
                      }`;
                  return (
                    <TabsTrigger
                      key={choice.id}
                      value={choice.id}
                      aria-label={choice.label}
                      title={statusHint}
                      data-active={isTabActive || undefined}
                      data-current={isCurrentEngine || undefined}
                      data-unready={!choice.ready || undefined}
                      className="om-sa-model-rail-btn"
                      onClick={isTabActive ? () => { setSearch(''); onBrowseEngine(choice.id); } : undefined}
                    >
                      <span className="om-sa-model-rail-avatar" data-engine={choice.id} aria-hidden="true">
                        <ProviderAvatar
                          name={choice.label}
                          provider={{ id: choice.agent?.icon ?? choice.id, custom: false }}
                          preferMark
                        />
                      </span>
                    </TabsTrigger>
                  );
                })}
              </TabsList>
            </Tabs>
          )}

          {/* Middle column: Search + Model list */}
          <div className="om-sa-model-col">
            <ModelPickerSearch
              value={search}
              onChange={setSearch}
              inputRef={searchInputRef}
            />

            {isFavoritesTab ? (
              <div className="om-sa-model-list" role="listbox" aria-label={t('Favorites')}>
                {favoriteRows.length === 0 ? (
                  <div className="om-sa-model-unavailable">
                    <p className="om-muted">
                      {query
                        ? t('No matching models')
                        : t('Bookmark models to switch across Agents in one click.')}
                    </p>
                    {canBookmarkCurrent && selectedModelMeta && (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-sa-model-empty-cta"
                        onClick={() => toggleFavorite(selection.engine, selectedModelMeta.id)}
                      >
                        <RiBookmarkLine size={13} />
                        <span>{t('Bookmark {model}', { model: selectedModelMeta.label })}</span>
                      </Button>
                    )}
                  </div>
                ) : (
                  favoriteRows.map(({ choice, model }) => {
                    const isSelected = selection.engine === choice.id && selection.model === model.id;
                    const isFav = favoriteSet.has(favoriteKey(choice.id, model.id));
                    const providerRef = { id: choice.agent?.icon ?? choice.id, custom: false };
                    const hasReasoning = Boolean(model.reasoning?.length);
                    return (
                      <div
                        key={`${choice.id}:${model.id}`}
                        className="om-sa-model-row"
                        data-active={isSelected || undefined}
                      >
                        <Button
                          variant="plain"
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          className="om-sa-model-row-main"
                          onClick={() => selectModel(choice, model)}
                        >
                          <span className="om-sa-model-avatar" data-engine={choice.id} aria-hidden="true">
                            <ModelAvatar name={model.label} modelId={model.id} provider={providerRef} preferMark />
                          </span>
                          <span className="om-sa-model-option-text">
                            <strong>{model.label}</strong>
                            {!cloud && <span className="om-sa-model-tag" data-tone={choice.id}>{choice.label}</span>}
                            {hasReasoning && (
                              <span className="om-sa-model-tag" data-tone="reasoning" aria-hidden="true">
                                <RiSparklingFill size={10} />
                              </span>
                            )}
                          </span>
                        </Button>
                        <div className="om-sa-model-row-end">
                          <Button
                            variant="plain"
                            className="om-sa-model-fav-btn"
                            data-favorited={isFav || undefined}
                            aria-label={t(isFav ? 'Remove from favorites' : 'Add to favorites')}
                            title={t(isFav ? 'Remove from favorites' : 'Add to favorites')}
                            aria-pressed={isFav}
                            onClick={event => {
                              event.stopPropagation();
                              toggleFavorite(choice.id, model.id);
                            }}
                          >
                            {isFav ? <RiBookmarkFill size={13} /> : <RiBookmarkLine size={13} />}
                          </Button>
                          {isSelected && <RiCheckLine size={14} className="om-sa-model-check" />}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            ) : activeRailChoice ? (() => {
              const choice = activeRailChoice;
              const allModels = choice.ready ? (choice.agent?.models ?? []) : [];
              const available = locked.length ? allModels.filter(m => !locked.some(row => row.id === m.id)) : allModels;
              const filteredModels = query ? available.filter(model => matchesChatModel(model, query)) : available;
              const isBookmarked = (model: AgentModel) => favoriteSet.has(favoriteKey(choice.id, model.id));
              const pinned = cloud && !query ? filteredModels.filter(isBookmarked) : [];
              const models = pinned.length ? [...pinned, ...filteredModels.filter(model => !isBookmarked(model))] : filteredModels;
              const providerRef = { id: choice.agent?.icon ?? choice.id, custom: false };
              const isDefaultSelected = selection.engine === choice.id && selection.model === 'default';
              const showDefaultRow = !cloud && (!query || choice.label.toLowerCase().includes(query) || 'default'.includes(query));
              const hasCustomSelected =
                !activeRuntime?.emptyModelGrant
                && !query
                && selection.engine === choice.id
                && selection.model !== 'default'
                && !allModels.some(m => m.id === selection.model) && !locked.some(m => m.id === selection.model);

              return (
                <div className="om-sa-model-list" role="listbox" aria-label={choice.label}>
                  {emptyGrant ? (
                    <div className="om-sa-model-unavailable">
                      <p className="om-muted">{t('No cloud models on your current plan.')}</p>
                      <Button variant="plain" className="om-sa-model-empty-cta" onClick={() => openGate()}>
                        {t('Upgrade')}
                      </Button>
                    </div>
                  ) : !choice.ready ? (
                    cloud && runtimesLoading ? (
                      <div className="om-sa-model-loading">
                        <Skeleton style={{ width: '100%', height: 32 }} />
                        <Skeleton style={{ width: '82%', height: 32 }} />
                      </div>
                    ) : (
                      <div className="om-sa-model-unavailable">
                        <p className="om-muted">
                          {!externalAgentSetup || (cloud && !runtimeOnline)
                            ? t('Cloud models are temporarily unavailable.')
                            : !runtimeOnline
                            ? t('This runtime is currently offline.')
                            : !choice.agent?.installed
                              ? t('Not installed')
                              : t('Sign-in required')}
                        </p>
                        {cloud && onRefreshRuntimes && (
                          <Button
                            variant="plain"
                            type="button"
                            className="om-sa-model-empty-cta"
                            onClick={() => onRefreshRuntimes()}
                          >
                            <RiRefreshLine size={13} />
                            <span>{t('Retry')}</span>
                          </Button>
                        )}
                        {externalAgentSetup && <Button
                          variant="plain"
                          type="button"
                          className="om-sa-model-empty-cta"
                          onClick={() => {
                            onOpenChange(false);
                            (!runtimeOnline && onOpenRuntimeSettings ? onOpenRuntimeSettings : onOpenAgentSettings)();
                          }}
                        >
                          <RiPlugLine size={13} />
                          <span>{t('Connect Agent')}</span>
                        </Button>}
                      </div>
                    )
                  ) : (
                    <>
                      {!activeRuntime?.emptyModelGrant && mediaToolsExpected && !agentSupportsOpenMotionTools(choice.agent ?? { id: choice.id }) && (
                        <div className="om-sa-model-capability-note" data-agent-capability="no-media-tools">
                          <RiInformationFill size={14} aria-hidden="true" />
                          <span>
                            {mediaReadyChoice
                              ? t('This Agent can’t generate AI images, video or audio here. Switch to {agent} to create media.', { agent: mediaReadyChoice.label })
                              : t('This Agent can’t generate AI images, video or audio here. Switch to Codex, Claude Code or OpenCode to create media.')}
                          </span>
                          {mediaReadyChoice && (
                            <Button
                              variant="plain"
                              type="button"
                              className="om-sa-model-capability-action"
                              data-agent-capability-action="switch"
                              onClick={() => selectModel(mediaReadyChoice, null)}
                            >
                              {t('Switch to {agent}', { agent: mediaReadyChoice.label })}
                            </Button>
                          )}
                        </div>
                      )}
                      {showDefaultRow && (
                        <div className="om-sa-model-row" data-active={isDefaultSelected || undefined}>
                          <Button
                            variant="plain"
                            type="button"
                            role="option"
                            aria-selected={isDefaultSelected}
                            className="om-sa-model-row-main"
                            onClick={() => selectModel(choice, null)}
                          >
                            <span className="om-sa-model-avatar" data-engine={choice.id} aria-hidden="true">
                              <ProviderAvatar name={choice.label} provider={providerRef} preferMark />
                            </span>
                            <span className="om-sa-model-option-text">
                              <strong>{choice.label}</strong>
                              <span className="om-sa-model-tag" data-tone="default">{t('Default')}</span>
                            </span>
                          </Button>
                          {isDefaultSelected && (
                            <div className="om-sa-model-row-end">
                              <RiCheckLine size={14} className="om-sa-model-check" />
                            </div>
                          )}
                        </div>
                      )}

                      {hasCustomSelected && (
                        <div className="om-sa-model-row" data-active>
                          <Button
                            variant="plain"
                            type="button"
                            role="option"
                            aria-selected
                            className="om-sa-model-row-main"
                            onClick={() => onOpenChange(false)}
                          >
                            <span className="om-sa-model-avatar" data-engine={choice.id} aria-hidden="true">
                              <ModelAvatar name={selection.model} modelId={selection.model} provider={providerRef} preferMark />
                            </span>
                            <span className="om-sa-model-option-text">
                              <strong>{selection.model}</strong>
                              {!cloud && <span className="om-sa-model-tag" data-tone={choice.id}>{choice.label}</span>}
                            </span>
                          </Button>
                          <div className="om-sa-model-row-end">
                            <RiCheckLine size={14} className="om-sa-model-check" />
                          </div>
                        </div>
                      )}

                      {inspectingEngine === choice.id && !allModels.length && (
                        <div className="om-sa-model-loading">
                          <Skeleton style={{ width: '100%', height: 32 }} />
                          <Skeleton style={{ width: '82%', height: 32 }} />
                        </div>
                      )}

                      {models.map((model, index) => {
                        const isSelected = selection.engine === choice.id && selection.model === model.id;
                        const isFav = isBookmarked(model);
                        const hasReasoning = Boolean(model.reasoning?.length);
                        return (
                          <Fragment key={`${choice.id}:${model.id}`}>
                            {pinned.length > 0 && (index === 0 || index === pinned.length) && (
                              <div className="om-sa-model-section-label" role="presentation">{t(index === 0 ? 'Favorites' : 'All')}</div>
                            )}
                            <div
                              className="om-sa-model-row"
                              data-active={isSelected || undefined}
                            >
                              <Button
                                variant="plain"
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                className="om-sa-model-row-main"
                                onClick={() => selectModel(choice, model)}
                              >
                                <span className="om-sa-model-avatar" data-engine={choice.id} aria-hidden="true">
                                  <ModelAvatar name={model.label} modelId={model.id} provider={providerRef} preferMark />
                                </span>
                                <span className="om-sa-model-option-text">
                                  <strong>{model.label}</strong>
                                  {trialModels.has(model.id.slice(model.id.indexOf('/') + 1)) && (
                                    <span className="om-sa-model-tag">{t('Free trial for new users')}</span>
                                  )}
                                  {hasReasoning && (
                                    <span className="om-sa-model-tag" data-tone="reasoning" aria-hidden="true">
                                      <RiSparklingFill size={10} />
                                    </span>
                                  )}
                                </span>
                              </Button>
                              <div className="om-sa-model-row-end">
                                <Button
                                  variant="plain"
                                  className="om-sa-model-fav-btn"
                                  data-favorited={isFav || undefined}
                                  aria-label={t(isFav ? 'Remove from favorites' : 'Add to favorites')}
                                  title={t(isFav ? 'Remove from favorites' : 'Add to favorites')}
                                  aria-pressed={isFav}
                                  onClick={event => {
                                    event.stopPropagation();
                                    toggleFavorite(choice.id, model.id);
                                  }}
                                >
                                  {isFav ? <RiBookmarkFill size={13} /> : <RiBookmarkLine size={13} />}
                                </Button>
                                {isSelected && <RiCheckLine size={14} className="om-sa-model-check" />}
                              </div>
                            </div>
                          </Fragment>
                        );
                      })}

                      <LockedChatModels previews={choice.ready ? previews : undefined} providerRef={providerRef}
                        showHeading={!query && models.length > 0} openGate={openGate} />
                      {query && !showDefaultRow && !previews.length && filteredModels.length === 0 && (
                        <div className="om-sa-model-unavailable">
                          <p className="om-muted">{t('No matching models')}</p>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })() : null}
          </div>

          {/* Right column: Thinking Level selector for ANY Agent model that supports reasoning */}
          {thinkingTarget && (
            <div className="om-sa-model-thinking-col" aria-label={t('Thinking level')}>
              <div className="om-sa-model-thinking-head">
                <span className="om-sa-popover-label">{t('Thinking level')}</span>
                <span className="om-sa-model-thinking-badge" title={thinkingTarget.model.label}>
                  {thinkingTarget.model.label}
                </span>
              </div>
              <div className="om-sa-model-thinking-list" role="listbox" aria-label={t('Thinking level')}>
                {(['default', ...thinkingTarget.levels] as const).map(level => {
                  const isLevelActive = thinkingTarget.activeLevel === level;
                  return (
                    <Button
                      key={level}
                      variant="plain"
                      type="button"
                      role="option"
                      aria-selected={isLevelActive}
                      data-active={isLevelActive || undefined}
                      className="om-sa-model-thinking-option"
                      onClick={() => selectThinkingLevel(thinkingTarget.engine, thinkingTarget.model.id, level)}
                    >
                      <span>{formatReasoningLabel(level, t)}</span>
                      {isLevelActive && <RiCheckLine size={14} />}
                    </Button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {!isUltra && !isTeamNonOwner && footerPlan && !mixedPlans ? (
          <Button variant="plain" className="om-sa-model-yearend-bar" onClick={() => openGate(footerPlan)}>
            <RiFlashlightFill size={11} />
            <span className="om-sa-model-yearend-copy">{t('Upgrade plan for this model')}</span>
            <span className="om-sa-model-yearend-cta">{t('Upgrade')}</span>
          </Button>
        ) : null}
        {!isUltra && !isTeamNonOwner && mixedPlans && (() => {
          const yearEndSource = productCampaignSource('header_pricing');
          const pricingHref = (persistAuthContext = false) => pickerPricingHref({
            locale, source: yearEndSource, hookId: 'model_picker_upgrade', entryId: campaignEntryId, studioId, account, cloudWeb, persistAuthContext,
          });
          const openPricingBar = (event: MouseEvent<HTMLAnchorElement>) => {
            const clickedId = campaignEntryId;
            trackGate(clickedId);
            event.currentTarget.href = pricingHref(cloudWeb);
            // Cloud Web has no local account refresh: the hosted checkout return is followed through markExternalCheckoutPending.
            if (cloudWeb) markExternalCheckoutPending('model_picker_upgrade', clickedId, { studioId });
            else markMixedPlanCheckoutReturn(clickedId);
            // Cloud Web opens Pricing in a new tab from the link itself.
            if (!cloudWeb) routeUpgradeClick(event, yearEndSource, clickedId, { context: { hookId: 'model_picker_upgrade', studioId, modality: 'all' } });
            onOpenChange(false);
            window.setTimeout(() => setCampaignEntryId(newCampaignEntryId()), 0);
          };
          return (
            <a
              className="om-sa-model-yearend-bar"
              href={pricingHref()}
              {...(cloudWeb ? { target: '_blank', rel: 'noopener noreferrer' } : pricingLinkTargetProps())}
              onClick={openPricingBar}
              onAuxClick={(event: MouseEvent<HTMLAnchorElement>) => {
                if (event.button !== 1) return;
                openPricingBar(event);
              }}
            >
              <RiFlashlightFill size={11} />
              <span className="om-sa-model-yearend-copy">{t('Upgrade plan for this model')}</span>
              <span className="om-sa-model-yearend-cta">{t('Upgrade')}</span>
            </a>
          );
        })()}
        {showYearEnd && (
          <ModelPickerYearEndBar
            open={open}
            surface="agent"
            studioId={studioId}
            account={account}
            onClose={() => onOpenChange(false)}
          />
        )}

        {!cloud && <div className="om-sa-model-menu-foot">
          <Button
            variant="plain"
            type="button"
            className="om-sa-model-foot-btn"
            onClick={() => {
              onOpenChange(false);
              (onOpenRuntimeSettings ?? onOpenAgentSettings)();
            }}
          >
            <RiComputerLine size={14} />
            <span>{t('Connected Computers')}</span>
            <RiArrowRightUpLine size={13} />
          </Button>
          <Button
            variant="plain"
            type="button"
            className="om-sa-model-foot-btn"
            onClick={() => {
              onOpenChange(false);
              onOpenAgentSettings();
            }}
          >
            <RiRobotLine size={14} />
            <span>{t('Manage Local Agents')}</span>
            <RiArrowRightUpLine size={13} />
          </Button>
        </div>}
      </div>
    </Popover>
  );
}
