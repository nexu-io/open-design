import { BRAND } from '@shared/brand';
import type { Preferences } from '../../store/preferences';
import { use } from 'react';
import { PortalContainer } from '../../productRoot';
import React, { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiArrowRightUpLine from 'open-design-ui/icons/arrow-right-up-line';
import RiBookmarkFill from 'open-design-ui/icons/bookmark-fill';
import RiBookmarkLine from 'open-design-ui/icons/bookmark-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiEyeLine from 'open-design-ui/icons/eye-line';
import RiEyeOffLine from 'open-design-ui/icons/eye-off-line';
import RiInformationLine from 'open-design-ui/icons/information-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiPlugLine from 'open-design-ui/icons/plug-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiRobot2Line from 'open-design-ui/icons/robot-2-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiToolsLine from 'open-design-ui/icons/tools-line';
import { resolveAgentBrandId } from '@shared/brand-icons';
import { isModelAvailable } from '@shared/model-capabilities';
import {
  agentSupportsOpenTvTools,
  formatReasoningLabel,
  getAgentModelItems,
  getLocalAgentProbeState,
  matchSupportedReasoning,
  resolveReasoningForModel,
} from '@shared/agent-utils';
import type { AgentModelOption, LocalAgentInfo } from '@shared/types';
import { useAgentTextModels } from '../../store/useAgentTextModels';
import { useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/store/useI18n';
import { AgentAvatar, ModelAvatar } from '@/components/common/BrandIcons';
import { getLocalAgentProbeCopy } from '@/i18n/local-agents';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { trackUiClick } from '@/tracking/tracert';
import { useElementViewed } from '@/tracking/useElementViewed';
import { LazyStyle } from '@/components/common/LazyStyle';
import agentPanelCss from './agent-panel.css?inline';

const FAVORITES_KEY = 'agent.favorites.v1';
const MEMORY_KEY = 'agent.memory.v1';
const FAVORITES_TAB_ID = '__favorites__';
const CLOUD_AGENT_ID = 'cloud';

interface FavoriteItem {
  agentId: string;
  modelId: string;
  reasoning?: string;
}

interface AgentMemory {
  modelId?: string;
  reasoning?: string;
}

function readFavorites(preferences: Preferences): FavoriteItem[] {
  try {
    const raw = preferences.get(FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is FavoriteItem =>
            Boolean(item && typeof item.agentId === 'string' && typeof item.modelId === 'string'),
        )
      : [];
  } catch {
    return [];
  }
}

function readAgentMemory(preferences: Preferences): Record<string, AgentMemory> {
  try {
    const raw = preferences.get(MEMORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, AgentMemory>)
      : {};
  } catch {
    return {};
  }
}

function canonicalizeAgentId(raw?: string): string {
  if (!raw || raw === 'builtin' || raw === 'native') return 'opentv-native';
  return raw;
}

function agentShortBadge(agent: LocalAgentInfo, isZh: boolean): string {
  if (agent.id === 'opentv-native') return BRAND.displayName;
  if (agent.id === 'codex') return 'Codex';
  if (agent.id === 'claude' || agent.id === 'openclaude') return 'Claude';
  if (agent.id === 'gemini') return 'Gemini';
  if (agent.id === 'opencode') return 'OpenCode';
  if (agent.id === 'agy') return 'AGY';
  const clean = agent.label.trim();
  if (clean.length <= 10) return clean;
  return isZh ? clean.slice(0, 6) : clean.slice(0, 10);
}

export interface AgentModelPickerProps {
  agentId: string;
  modelId: string;
  reasoning?: string;
  onSelect: (next: { agentId: string; modelId: string; reasoning?: string }) => void;
  onOpen?: () => void;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
  disabled?: boolean;
  compact?: boolean;
  cloudMode?: boolean;
  emptyLabel?: string;
  isZh?: boolean;
  testId?: string;
  trackingArea?: 'home_composer' | 'agent_panel';
}

export const AgentModelPicker = React.memo<AgentModelPickerProps>(({
  agentId,
  modelId,
  reasoning,
  onSelect,
  onOpen,
  side = 'top',
  align = 'start',
  disabled = false,
  compact = false,
  cloudMode = false,
  emptyLabel,
  isZh = true,
  testId,
  trackingArea,
}) => {
  const t = useI18n();
  const cloudAgentModels = useAppStore((s) => s.cloudAgentModels);
  const allLocalAgents = useAppStore((s) => s.allLocalAgents);
  const localAgents = useAppStore((s) => s.localAgents);
  const { textModels: nativeTextModels } = useAgentTextModels('opentv-native', undefined, undefined, 'session');
  const modelsLoaded = useAppStore((s) => s.modelsLoaded);
  const modelsStatus = useAppStore((s) => s.modelsStatus);
  const modelsLoading = modelsStatus !== 'error' && (!modelsLoaded || modelsStatus === 'loading' || modelsStatus === 'idle');
  const accountStatus = useAppStore((s) => s.accountStatus);
  const refreshAgents = useAppStore((s) => s.refreshAgents);
  const inspectLocalAgent = useAppStore((s) => s.inspectLocalAgent);
  const cancelInspectLocalAgent = useAppStore((s) => s.cancelInspectLocalAgent);
  const openModal = useAppStore((s) => s.openModal);
  const probeCopy = getLocalAgentProbeCopy(isZh ? 'zh-CN' : 'en-US');

  const canonicalAgentId = cloudMode ? CLOUD_AGENT_ID : canonicalizeAgentId(agentId);
  const [open, setOpen] = useState(false);
  useElementViewed(
    Boolean(open && trackingArea),
    open && trackingArea ? `${trackingArea}:agent_picker` : null,
    trackingArea ?? 'home_composer',
    'agent_picker',
  );
  const [activeTab, setActiveTab] = useState<string>(canonicalAgentId);
  const [search, setSearch] = useState('');
  const [showAllAgents, setShowAllAgents] = useState(false);
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const preferences = useAppStore(s => s.preferences);
  const [favorites, setFavorites] = useState<FavoriteItem[]>(() => readFavorites(preferences));
  const [memory, setMemory] = useState<Record<string, AgentMemory>>(() => readAgentMemory(preferences));
  const [popoverStyle, setPopoverStyle] = useState<React.CSSProperties>({});

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const autoInspectedRef = useRef<Set<string>>(new Set());

  const signedIn = Boolean(accountStatus?.signedIn);

  const { nativeEntry, nativeModelMetaMap } = useMemo(() => {
    const textModels = [...nativeTextModels]
      .filter(
        (m) => signedIn || m.providerKind !== 'opendesign-account' || m.id === modelId,
      )
      .sort((a, b) => Number(!isModelAvailable(a)) - Number(!isModelAvailable(b)));
    const metaMap = new Map<string, { available: boolean; priceLabel?: string }>();
    const items: AgentModelOption[] = textModels.map((m) => {
      metaMap.set(m.id, { available: isModelAvailable(m), priceLabel: m.priceLabel });
      return {
        id: m.id,
        label: m.displayName || m.name,
        source: 'alias',
      };
    });
    const entry: LocalAgentInfo = {
      id: 'opentv-native',
      label: isZh ? `${BRAND.displayName} 智能导演` : `${BRAND.displayName} Native`,
      bin: 'builtin',
      installed: true,
      supportsMcp: true,
      auth: 'ready',
      models: items.map((i) => i.id),
      modelItems: items,
      description: isZh
        ? '内置原生视频导演引擎，直接操控画布节点、故事设定与成片剪辑'
        : 'Built-in director engine for canvas workflows, story bibles, and video assembly',
    };
    return { nativeEntry: entry, nativeModelMetaMap: metaMap };
  }, [nativeTextModels, signedIn, modelId, isZh]);

  const discoveredCliAgents = allLocalAgents.length > 0 ? allLocalAgents : localAgents;

  const { cloudEntry, cloudProviderMap } = useMemo(() => {
    const providerMap = new Map<string, string>();
    const items: AgentModelOption[] = cloudAgentModels.map((m) => {
      if (m.provider) providerMap.set(m.id, m.provider);
      return {
        id: m.id,
        label: m.label,
        source: 'alias',
      };
    });
    const entry: LocalAgentInfo = {
      id: CLOUD_AGENT_ID,
      label: t.agentPicker.cloudModels,
      bin: 'builtin',
      installed: true,
      supportsMcp: true,
      auth: 'ready',
      models: items.map((i) => i.id),
      modelItems: items,
    };
    return { cloudEntry: entry, cloudProviderMap: providerMap };
  }, [cloudAgentModels, t.agentPicker.cloudModels]);

  const allAgents = useMemo(() => {
    if (cloudMode) return [cloudEntry];
    const others = discoveredCliAgents.filter((a) => a.id !== 'opentv-native');
    // Sort: installed & ready first, then installed needing auth, then uninstalled
    const sorted = [...others].sort((a, b) => {
      const score = (x: LocalAgentInfo) =>
        x.installed ? (x.auth === 'missing' ? 1 : 2) : 0;
      return score(b) - score(a);
    });
    return [nativeEntry, ...sorted];
  }, [cloudMode, cloudEntry, nativeEntry, discoveredCliAgents]);

  const visibleAgents = useMemo(() => {
    return allAgents.filter(
      (a) => showAllAgents || a.installed || a.id === canonicalAgentId,
    );
  }, [allAgents, showAllAgents, canonicalAgentId]);

  const activeAgent = cloudMode
    ? cloudEntry
    : allAgents.find((a) => a.id === canonicalAgentId) ?? nativeEntry;
  const activeAgentModels = useMemo(() => getAgentModelItems(activeAgent), [activeAgent]);
  const selectedModelMeta = useMemo(
    () => activeAgentModels.find((m) => m.id === modelId),
    [activeAgentModels, modelId],
  );

  const explicitReasoning = !cloudMode && reasoning && reasoning !== 'default' ? reasoning : null;
  const activeReasoningMatched = cloudMode
    ? null
    : selectedModelMeta
      ? matchSupportedReasoning(selectedModelMeta.reasoning, reasoning)
      : explicitReasoning;

  const isFavoritesTab = !cloudMode && activeTab === FAVORITES_TAB_ID;
  const browsingAgent = cloudMode
    ? cloudEntry
    : !isFavoritesTab
      ? allAgents.find((a) => a.id === activeTab) ?? activeAgent
      : undefined;

  // Determine right-hand Thinking column target
  const thinkingTarget = useMemo<{
    agent: LocalAgentInfo;
    model: AgentModelOption;
    levels: string[];
    activeLevel: string;
  } | null>(() => {
    if (cloudMode) return null;
    if (selectedModelMeta?.reasoning?.length) {
      return {
        agent: activeAgent,
        model: selectedModelMeta,
        levels: selectedModelMeta.reasoning,
        activeLevel: activeReasoningMatched ?? 'default',
      };
    }
    return null;
  }, [selectedModelMeta, activeAgent, activeReasoningMatched]);

  const hasThinkingColumn = Boolean(thinkingTarget);

  const updatePopoverPosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const panelEl = el.closest<HTMLElement>('.otv-agent-sidebar, .otv-agent-floating');
    const panelRect = panelEl?.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const edgeMargin = 10;

    // Keep the compact 2-zone picker cleanly aligned within the chat panel when space permits
    const baseWidth = cloudMode
      ? 308
      : hasThinkingColumn
        ? 492
        : panelRect
          ? Math.min(384, Math.max(316, Math.round(panelRect.width - 16)))
          : 368;
    const width = Math.min(baseWidth, vw - edgeMargin * 2);

    const gap = 8;
    const spaceAbove = rect.top - gap - edgeMargin;
    const spaceBelow = vh - rect.bottom - gap - edgeMargin;
    const desiredHeight = 360;
    const openBelow =
      side === 'bottom'
        ? spaceBelow >= desiredHeight || spaceBelow >= spaceAbove
        : spaceAbove < desiredHeight && spaceBelow > spaceAbove;
    const availableHeight = openBelow ? spaceBelow : spaceAbove;
    const height = Math.max(0, Math.min(desiredHeight, Math.floor(availableHeight)));

    let left: number;
    if (panelRect && width <= panelRect.width - 12) {
      left = panelRect.left + Math.round((panelRect.width - width) / 2);
    } else if (panelRect) {
      left = panelRect.right - width - 8;
    } else {
      left = align === 'end' ? rect.right - width : rect.left;
    }
    if (left + width > vw - edgeMargin) left = vw - edgeMargin - width;
    if (left < edgeMargin) left = edgeMargin;

    setPopoverStyle({
      position: 'fixed',
      ...(openBelow ? { top: Math.round(rect.bottom + gap) } : { bottom: Math.round(vh - rect.top + gap) }),
      left: Math.round(left),
      width: Math.round(width),
      height: panelRect ? height : undefined,
      maxHeight: height,
    });
  }, [align, side, hasThinkingColumn, cloudMode]);

  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  useEffect(() => {
    if (open) {
      setActiveTab(canonicalAgentId);
      setSearch('');
      onOpenRef.current?.();
      const frame = requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        popoverRef.current
          ?.querySelector('.otv-picker-model-row[data-active="true"]')
          ?.scrollIntoView({ block: 'nearest' });
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [open, canonicalAgentId]);

  useEffect(() => {
    if (!open) return;
    updatePopoverPosition();
    if (!cloudMode) void refreshAgents();
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePopoverPosition);
    window.addEventListener('scroll', updatePopoverPosition, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePopoverPosition);
      window.removeEventListener('scroll', updatePopoverPosition, true);
    };
  }, [open, updatePopoverPosition, refreshAgents, cloudMode]);

  const favoriteSet = useMemo(
    () => new Set(favorites.map((f) => `${f.agentId}\0${f.modelId}`)),
    [favorites],
  );

  const toggleFavorite = (targetAgentId: string, targetModelId: string) => {
    const key = `${targetAgentId}\0${targetModelId}`;
    const exists = favoriteSet.has(key);
    const next = exists
      ? favorites.filter((f) => `${f.agentId}\0${f.modelId}` !== key)
      : [{ agentId: targetAgentId, modelId: targetModelId, reasoning }, ...favorites].slice(0, 24);
    setFavorites(next);
    try {
      preferences.set(FAVORITES_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const commitSelection = (
    targetAgent: LocalAgentInfo,
    targetModel: AgentModelOption | null,
    explicitLevel?: string,
    closeAfter?: boolean,
  ) => {
    const nextModelId = targetModel ? targetModel.id : 'default';
    const remembered = memory[targetAgent.id];
    const nextReasoning =
      explicitLevel !== undefined
        ? explicitLevel
        : targetModel
          ? resolveReasoningForModel(
              targetModel,
              reasoning,
              remembered?.modelId === targetModel.id ? remembered.reasoning : remembered?.reasoning,
            )
          : 'default';

    const nextMem = {
      ...memory,
      [targetAgent.id]: {
        modelId: nextModelId,
        reasoning: nextReasoning,
      },
    };
    setMemory(nextMem);
    try {
      useAppStore.getState().preferences.set(MEMORY_KEY, JSON.stringify(nextMem));
    } catch {
      // ignore
    }

    onSelect({
      agentId: targetAgent.id,
      modelId: nextModelId,
      reasoning: nextReasoning === 'default' ? undefined : nextReasoning,
    });

    // Only inspect on demand when the user actively selects an explicitly unchecked installed CLI agent.
    if (
      !cloudMode &&
      targetAgent.id !== 'opentv-native' &&
      targetAgent.installed &&
      targetAgent.probeState === 'unchecked' &&
      (!targetModel || targetModel.source === 'alias')
    ) {
      void inspectLocalAgent(targetAgent.id);
    }

    const isSameModel = canonicalAgentId === targetAgent.id && modelId === nextModelId;
    const hasReasoning = Boolean(targetModel?.reasoning?.length);
    if (closeAfter || isSameModel || !hasReasoning) {
      setOpen(false);
    }
  };

  const handleInspectSingle = useCallback(async (targetId: string) => {
    setInspectingId(targetId);
    try {
      await inspectLocalAgent(targetId);
    } finally {
      setInspectingId((cur) => (cur === targetId ? null : cur));
    }
  }, [inspectLocalAgent]);

  const inspectIfUnchecked = useCallback(
    (ag: LocalAgentInfo | undefined) => {
      if (
        !ag ||
        ag.id === 'opentv-native' ||
        !ag.installed ||
        ag.probeState !== 'unchecked' ||
        autoInspectedRef.current.has(ag.id)
      ) {
        return;
      }
      autoInspectedRef.current.add(ag.id);
      void handleInspectSingle(ag.id);
    },
    [handleInspectSingle],
  );

  // If the picker opens directly on an already-active unchecked local CLI agent,
  // inspect ONLY that single agent once (never on the built-in tab, never auto-retrying failures).
  useEffect(() => {
    if (cloudMode || !open || isFavoritesTab || !browsingAgent) return;
    if (browsingAgent.id !== canonicalAgentId || browsingAgent.id === 'opentv-native') return;
    inspectIfUnchecked(browsingAgent);
  }, [cloudMode, open, isFavoritesTab, browsingAgent, canonicalAgentId, inspectIfUnchecked]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      if (browsingAgent && browsingAgent.id !== 'opentv-native') {
        await handleInspectSingle(browsingAgent.id);
      } else {
        await refreshAgents(true);
      }
    } finally {
      setRefreshing(false);
    }
  };

  const toolCapableFallback = useMemo(() => {
    return (
      allAgents.find(
        (a) => a.id === 'opentv-native' || (a.installed && a.auth !== 'missing' && agentSupportsOpenTvTools(a)),
      ) ?? nativeEntry
    );
  }, [allAgents, nativeEntry]);

  const query = search.trim().toLowerCase();

  const favoriteRows = useMemo(() => {
    if (!isFavoritesTab) return [];
    const byId = new Map(allAgents.map((a) => [a.id, a]));
    if (query) {
      const matches: Array<{ agent: LocalAgentInfo; model: AgentModelOption }> = [];
      for (const ag of allAgents) {
        if (!ag.installed || ag.auth === 'missing') continue;
        for (const m of getAgentModelItems(ag)) {
          if (
            m.label.toLowerCase().includes(query) ||
            m.id.toLowerCase().includes(query) ||
            ag.label.toLowerCase().includes(query)
          ) {
            matches.push({ agent: ag, model: m });
          }
        }
      }
      return matches;
    }
    const saved: Array<{ agent: LocalAgentInfo; model: AgentModelOption }> = [];
    for (const fav of favorites) {
      const ag = byId.get(canonicalizeAgentId(fav.agentId));
      if (!ag || !ag.installed || ag.auth === 'missing') continue;
      const found = getAgentModelItems(ag).find((m) => m.id === fav.modelId);
      if (found) saved.push({ agent: ag, model: found });
    }
    return saved;
  }, [isFavoritesTab, allAgents, favorites, query]);

  const isNativeLoadingTrigger =
    !cloudMode &&
    activeAgent.id === 'opentv-native' &&
    modelsLoading &&
    !selectedModelMeta &&
    (!modelId || modelId === 'default');
  const triggerPrimaryLabel = isNativeLoadingTrigger
    ? t.agentPicker.loadingModels
    : selectedModelMeta?.label ??
      (modelId && modelId !== 'default' ? modelId : activeAgent.label);
  const triggerSecondaryLabel = isNativeLoadingTrigger
    ? ''
    : activeReasoningMatched
      ? formatReasoningLabel(activeReasoningMatched, isZh)
      : cloudMode
        ? ''
        : modelId && modelId !== 'default'
          ? compact && activeAgent.id === 'opentv-native'
            ? ''
            : agentShortBadge(activeAgent, isZh)
          : t.agentPicker.defaultBadge;
  const triggerSecondaryTone = activeReasoningMatched ? 'reasoning' : activeAgent.id;
  const triggerTooltip = cloudMode
    ? activeReasoningMatched
      ? `${triggerPrimaryLabel} · ${formatReasoningLabel(activeReasoningMatched, isZh)}`
      : triggerPrimaryLabel
    : activeReasoningMatched
      ? `${activeAgent.label} · ${triggerPrimaryLabel} · ${formatReasoningLabel(activeReasoningMatched, isZh)}`
      : `${activeAgent.label} · ${triggerPrimaryLabel}`;

  const uninstalledCount = allAgents.filter((a) => !a.installed).length;

  return (
    <div ref={rootRef} className={`otv-picker-root ${compact ? 'is-compact' : ''}`}>
      <LazyStyle id="agent-panel" css={agentPanelCss} />
      <Button
        variant="plain"
        ref={triggerRef}
        type="button"
        className="otv-picker-trigger otv-editor-toggle"
        data-value={modelId}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid={testId}
        data-agent={canonicalAgentId}
        data-cloud={cloudMode || undefined}
        data-reasoning={activeReasoningMatched ?? 'default'}
        onClick={() => {
          if (!open && trackingArea) {
            trackUiClick(trackingArea, 'open_agent_picker');
          }
          setOpen((o) => !o);
        }}
        title={triggerTooltip}
      >
        <span className="otv-picker-avatar" data-engine={activeAgent.id} aria-hidden="true">
          {cloudMode ? (
            <ModelAvatar
              modelId={modelId}
              providerId={cloudProviderMap.get(modelId)}
              size="xs"
              preferMark
            />
          ) : (
            <AgentAvatar agent={activeAgent} size="xs" preferMark />
          )}
        </span>
        <span className="otv-picker-model-name otv-truncate">{triggerPrimaryLabel}</span>
        {triggerSecondaryLabel && (
          <span className="otv-picker-sub-badge" data-tone={triggerSecondaryTone}>
            {triggerSecondaryLabel}
          </span>
        )}
        <RiArrowDownSLine size={12} className="otv-picker-chevron" aria-hidden="true" />
      </Button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            className="otv-picker-popover"
            data-has-thinking={hasThinkingColumn || undefined}
            data-single-agent={cloudMode || undefined}
            style={popoverStyle}
            role="dialog"
            aria-label={t.agentPicker.selectTitle}
          >
            <div
              className="otv-picker-grid"
              data-has-thinking={hasThinkingColumn || undefined}
              data-single-agent={cloudMode || undefined}
            >
              {/* Left icon rail: Favorites + Agents (hidden in single-agent cloud mode) */}
              {!cloudMode && (
                <div className="otv-picker-rail">
                  <Tabs
                    orientation="vertical"
                    variant="text"
                    size="sm"
                    value={isFavoritesTab ? FAVORITES_TAB_ID : (browsingAgent?.id ?? activeAgent.id)}
                    onValueChange={(value) => {
                      const next = String(value);
                      setActiveTab(next);
                      setSearch('');
                      if (next !== FAVORITES_TAB_ID) {
                        inspectIfUnchecked(allAgents.find((ag) => ag.id === next));
                      }
                    }}
                    className="contents"
                  >
                    <TabsList className="contents" aria-label={t.agentPicker.agentList}>
                      <TabsTrigger
                        value={FAVORITES_TAB_ID}
                        aria-label={isZh ? '收藏模型' : 'Favorites'}
                        title={isZh ? '收藏与跨 Agent 搜索' : 'Favorites & search all'}
                        className="otv-picker-rail-btn"
                        onClick={() => setSearch('')}
                      >
                        <RiBookmarkLine size={15} />
                      </TabsTrigger>

                      <span className="otv-picker-rail-sep" aria-hidden="true" role="presentation" />

                      <div className="otv-picker-rail-agents" role="presentation">
                        {visibleAgents.map((ag) => {
                          const isCurrentEngine = canonicalAgentId === ag.id;
                          const probeState = getLocalAgentProbeState(ag);
                          const isSelectable = ag.installed && probeState !== 'auth_required';
                          const statusHint =
                            probeState === 'ready' ? ag.label : `${ag.label} · ${probeCopy.statusLabel[probeState]}`;
                          return (
                            <TabsTrigger
                              key={ag.id}
                              value={ag.id}
                              aria-label={ag.label}
                              title={statusHint}
                              data-current={isCurrentEngine || undefined}
                              data-unready={!isSelectable || undefined}
                              data-probe-state={probeState}
                              data-picker-agent={ag.id}
                              className="otv-picker-rail-btn"
                              onClick={() => {
                                setSearch('');
                                inspectIfUnchecked(ag);
                              }}
                            >
                              <span className="otv-picker-rail-avatar" data-engine={ag.id} aria-hidden="true">
                                <AgentAvatar agent={ag} size="sm" preferMark />
                              </span>
                            </TabsTrigger>
                          );
                        })}
                      </div>
                    </TabsList>
                  </Tabs>

                  {uninstalledCount > 0 && (
                    <Button
                      variant="plain"
                      type="button"
                      className="otv-picker-rail-btn otv-picker-rail-more"
                      title={
                        showAllAgents
                          ? isZh
                            ? '仅显示已安装 Agent'
                            : 'Show installed only'
                          : isZh
                            ? `显示未安装的 Agent (+${uninstalledCount})`
                            : `Show all Agents (+${uninstalledCount})`
                      }
                      onClick={() => setShowAllAgents((v) => !v)}
                    >
                      {showAllAgents ? <RiEyeOffLine size={14} /> : <RiEyeLine size={14} />}
                    </Button>
                  )}
                </div>
              )}

              {/* Middle column: Search + Capability + Model list */}
              <div className="otv-picker-col-models">
                <Input
                  ref={searchInputRef}
                  size="small"
                  type="text"
                  className="otv-picker-search-wrap"
                  data-panel-search-input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={
                    cloudMode
                      ? t.agentPicker.searchModels
                      : isFavoritesTab
                        ? t.agentPicker.searchAllReady
                        : t.agentPicker.searchAgentModels(browsingAgent?.label ?? '')
                  }
                  prefix={<RiSearchLine size={13} className="otv-picker-search-icon" aria-hidden="true" />}
                  suffix={
                    search || !cloudMode ? (
                      <span className="otv-picker-search-actions">
                        {search && (
                          <Button
                            variant="plain"
                            className="otv-picker-search-action"
                            aria-label={t.agentPicker.clearSearch}
                            onClick={() => {
                              setSearch('');
                              searchInputRef.current?.focus();
                            }}
                          >
                            <RiCloseLine size={12} />
                          </Button>
                        )}
                        {!cloudMode && (
                          <Button
                            variant="plain"
                            className="otv-picker-search-action"
                            title={t.agentPicker.refreshModels}
                            aria-label={t.agentPicker.refreshModels}
                            onClick={() => void handleRefresh()}
                          >
                            <RiRefreshLine size={12} className={refreshing ? 'otv-spin' : ''} />
                          </Button>
                        )}
                      </span>
                    ) : undefined
                  }
                />

                {isFavoritesTab ? (
                  <div className="otv-picker-list" role="listbox" aria-label={isZh ? '收藏模型' : 'Favorites'}>
                    {favoriteRows.length === 0 ? (
                      <div className="otv-picker-unavailable">
                        <p className="otv-picker-muted">
                          {query
                            ? isZh
                              ? '未找到匹配的模型'
                              : 'No matching models'
                            : isZh
                              ? '收藏常用模型后，可一键跨 Agent 快速切换。'
                              : 'Bookmark models to switch across Agents in one click.'}
                        </p>
                        {!query && selectedModelMeta && (
                          <Button
                            variant="plain"
                            type="button"
                            className="otv-picker-empty-cta"
                            onClick={() => toggleFavorite(activeAgent.id, selectedModelMeta.id)}
                          >
                            <RiBookmarkLine size={12} />
                            <span>
                              {isZh
                                ? `收藏 ${selectedModelMeta.label}`
                                : `Bookmark ${selectedModelMeta.label}`}
                            </span>
                          </Button>
                        )}
                      </div>
                    ) : (
                      favoriteRows.map(({ agent: ag, model: item }) => {
                        const isSelected = canonicalAgentId === ag.id && modelId === item.id;
                        const isFav = favoriteSet.has(`${ag.id}\0${item.id}`);
                        const hasReasoning = Boolean(item.reasoning?.length);
                        return (
                          <div
                            key={`${ag.id}:${item.id}`}
                            className="otv-picker-model-row"
                            data-active={isSelected || undefined}
                          >
                            <Button
                              variant="plain"
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              className="otv-picker-model-main"
                              onClick={() => commitSelection(ag, item)}
                            >
                              <span className="otv-picker-row-avatar" data-engine={ag.id} aria-hidden="true">
                                <ModelAvatar
                                  modelId={item.id}
                                  fallbackBrand={resolveAgentBrandId(ag)}
                                  size="xs"
                                  preferMark
                                />
                              </span>
                              <span className="otv-picker-model-text">
                                <strong className="otv-truncate">{item.label}</strong>
                                <span className="otv-picker-tag">{agentShortBadge(ag, isZh)}</span>
                                {hasReasoning && (
                                  <span className="otv-picker-tag" data-tone="reasoning" aria-hidden="true">
                                    <RiSparkling2Line size={10} />
                                  </span>
                                )}
                              </span>
                            </Button>
                            <div className="otv-picker-model-end">
                              <Button
                                variant="plain"
                                className="otv-picker-fav-btn"
                                data-favorited={isFav || undefined}
                                aria-label={isZh ? '取消收藏' : 'Remove favorite'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleFavorite(ag.id, item.id);
                                }}
                              >
                                {isFav ? <RiBookmarkFill size={12} /> : <RiBookmarkLine size={12} />}
                              </Button>
                              {isSelected && <RiCheckLine size={13} className="otv-picker-check" />}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : browsingAgent ? (() => {
                  const probeState = getLocalAgentProbeState(browsingAgent);
                  const isSelectable = browsingAgent.installed && probeState !== 'auth_required';
                  const isInspectingCurrent = inspectingId === browsingAgent.id;
                  const allItems = isSelectable ? getAgentModelItems(browsingAgent) : [];
                  const filteredItems = query
                    ? allItems.filter(
                        (m) =>
                          m.label.toLowerCase().includes(query) ||
                          m.id.toLowerCase().includes(query),
                      )
                    : allItems;
                  const isDefaultSelected =
                    canonicalAgentId === browsingAgent.id && (!modelId || modelId === 'default');
                  const showDefaultRow =
                    !cloudMode &&
                    (!query ||
                      browsingAgent.label.toLowerCase().includes(query) ||
                      'default'.includes(query) ||
                      t.agentPicker.defaultBadge.toLowerCase().includes(query));
                  const hasCustomSelected =
                    !query &&
                    canonicalAgentId === browsingAgent.id &&
                    Boolean(modelId && modelId !== 'default') &&
                    !allItems.some((m) => m.id === modelId);
                  const supportsTools = cloudMode || agentSupportsOpenTvTools(browsingAgent);
                  const isLocalCli = !cloudMode && browsingAgent.id !== 'opentv-native';
                  const isBookmarked = (item: AgentModelOption) =>
                    favoriteSet.has(`${browsingAgent.id}\0${item.id}`);
                  const pinnedItems =
                    cloudMode && !query ? filteredItems.filter(isBookmarked) : [];
                  const orderedItems = pinnedItems.length
                    ? [...pinnedItems, ...filteredItems.filter((item) => !isBookmarked(item))]
                    : filteredItems;

                  return (
                    <>
                      {!cloudMode && (
                        <div className="otv-picker-agent-meta">
                        <span className="otv-picker-agent-meta-title otv-truncate">
                          {browsingAgent.label}
                        </span>
                        <span className="otv-picker-agent-meta-pills">
                          {isLocalCli && probeState !== 'not_installed' && probeState !== 'ready' && (
                            <span
                              className="otv-picker-cap-pill"
                              data-testid="picker-agent-probe-pill"
                              data-tone={probeState === 'auth_required' ? 'warning' : probeState === 'failed' ? 'danger' : 'unchecked'}
                            >
                              {isInspectingCurrent ? probeCopy.checking : probeCopy.authStatusLabel[probeState]}
                            </span>
                          )}
                          {isLocalCli && isInspectingCurrent && (
                            <Button
                              variant="plain"
                              type="button"
                              className="otv-picker-cap-switch"
                              data-testid="picker-agent-cancel-check"
                              onClick={() => cancelInspectLocalAgent(browsingAgent.id)}
                            >
                              {probeCopy.cancel}
                            </Button>
                          )}
                          {supportsTools && (
                            <span className="otv-picker-cap-pill">
                              <RiToolsLine size={10} />
                              <span>{isZh ? '画布工具' : 'Canvas tools'}</span>
                            </span>
                          )}
                          {browsingAgent.version && (
                            <span className="otv-picker-version">{browsingAgent.version}</span>
                          )}
                        </span>
                      </div>
                      )}

                      <div className="otv-picker-list" role="listbox" aria-label={browsingAgent.label}>
                        {!isSelectable ? (
                          <div className="otv-picker-unavailable">
                            <p className="otv-picker-muted">
                              {!browsingAgent.installed
                                ? isZh
                                  ? `${browsingAgent.label} 尚未安装到本机`
                                  : `${browsingAgent.label} is not installed`
                                : browsingAgent.loginHint ||
                                  (isZh
                                    ? `${browsingAgent.label} 需要先登录授权`
                                    : `${browsingAgent.label} requires sign-in`)}
                            </p>
                            {browsingAgent.installed && (
                              <Button
                                variant="plain"
                                type="button"
                                className="otv-picker-empty-cta"
                                data-testid="picker-agent-retry-check"
                                disabled={isInspectingCurrent}
                                onClick={() => void handleInspectSingle(browsingAgent.id)}
                              >
                                <RiRefreshLine size={12} className={isInspectingCurrent ? 'otv-spin' : ''} />
                                <span>{probeCopy.recheck}</span>
                              </Button>
                            )}
                            <Button
                              variant="plain"
                              type="button"
                              className="otv-picker-empty-cta"
                              onClick={() => {
                                setOpen(false);
                                openModal('settings', 'local');
                              }}
                            >
                              <RiPlugLine size={12} />
                              <span>{isZh ? '前往设置配置' : 'Configure in Settings'}</span>
                            </Button>
                          </div>
                        ) : (
                          <>
                            {isLocalCli && probeState === 'failed' && (
                              <div className="otv-picker-cap-note" data-tone="danger" data-testid="picker-agent-probe-banner">
                                <RiInformationLine size={13} aria-hidden="true" />
                                <div className="otv-picker-cap-note-body">
                                  <span>{browsingAgent.discoveryError || probeCopy.lastCheckFailed}</span>
                                  <Button
                                    variant="plain"
                                    type="button"
                                    className="otv-picker-cap-switch"
                                    data-testid="picker-agent-manual-check"
                                    disabled={isInspectingCurrent}
                                    onClick={() => void handleInspectSingle(browsingAgent.id)}
                                  >
                                    {isInspectingCurrent ? probeCopy.checking : probeCopy.retryCheck}
                                  </Button>
                                </div>
                              </div>
                            )}

                            {!supportsTools && (
                              <div className="otv-picker-cap-note">
                                <RiInformationLine size={13} aria-hidden="true" />
                                <div className="otv-picker-cap-note-body">
                                  <span>
                                    {isZh
                                      ? `该 Agent 仅支持纯对话，无法直接操控画布节点与生成素材。`
                                      : `This Agent runs in chat-only mode and cannot control ${BRAND.displayName} canvas tools.`}
                                  </span>
                                  <Button
                                    variant="plain"
                                    type="button"
                                    className="otv-picker-cap-switch"
                                    onClick={() => {
                                      const memModel = memory[toolCapableFallback.id]?.modelId;
                                      const fallbackModels = getAgentModelItems(toolCapableFallback);
                                      const picked =
                                        fallbackModels.find((m) => m.id === memModel) ??
                                        fallbackModels[0] ??
                                        null;
                                      commitSelection(toolCapableFallback, picked, undefined, true);
                                    }}
                                  >
                                    {isZh
                                      ? `切换至 ${toolCapableFallback.label}`
                                      : `Switch to ${toolCapableFallback.label}`}
                                  </Button>
                                </div>
                              </div>
                            )}

                            {showDefaultRow && (
                              <div
                                className="otv-picker-model-row"
                                data-active={isDefaultSelected || undefined}
                              >
                                <Button
                                  variant="plain"
                                  type="button"
                                  role="option"
                                  aria-selected={isDefaultSelected}
                                  className="otv-picker-model-main"
                                  onClick={() => commitSelection(browsingAgent, null, 'default', true)}
                                >
                                  <span
                                    className="otv-picker-row-avatar"
                                    data-engine={browsingAgent.id}
                                    aria-hidden="true"
                                  >
                                    <AgentAvatar agent={browsingAgent} size="xs" preferMark />
                                  </span>
                                  <span className="otv-picker-model-text">
                                    <strong className="otv-truncate">{browsingAgent.label}</strong>
                                    <span className="otv-picker-tag" data-tone="default">
                                      {isZh ? '默认' : 'Default'}
                                    </span>
                                  </span>
                                </Button>
                                {isDefaultSelected && (
                                  <div className="otv-picker-model-end">
                                    <RiCheckLine size={13} className="otv-picker-check" />
                                  </div>
                                )}
                              </div>
                            )}

                            {hasCustomSelected && (
                              <div className="otv-picker-model-row" data-active="true">
                                <Button
                                  variant="plain"
                                  type="button"
                                  role="option"
                                  aria-selected
                                  className="otv-picker-model-main"
                                  onClick={() => setOpen(false)}
                                >
                                  <span className="otv-picker-row-avatar" aria-hidden="true">
                                    <ModelAvatar
                                      modelId={modelId}
                                      fallbackBrand={resolveAgentBrandId(browsingAgent)}
                                      size="xs"
                                      preferMark
                                    />
                                  </span>
                                  <span className="otv-picker-model-text">
                                    <strong className="otv-truncate">{modelId}</strong>
                                    <span className="otv-picker-tag">{isZh ? '当前' : 'Active'}</span>
                                  </span>
                                </Button>
                                <div className="otv-picker-model-end">
                                  <RiCheckLine size={13} className="otv-picker-check" />
                                </div>
                              </div>
                            )}

                            {inspectingId === browsingAgent.id && !allItems.length && (
                              <div className="otv-picker-skeleton-list" aria-busy="true">
                                <div className="otv-picker-skeleton-bar" />
                                <div className="otv-picker-skeleton-bar is-short" />
                              </div>
                            )}

                            {orderedItems.map((item, index) => {
                              const isSelected =
                                canonicalAgentId === browsingAgent.id && modelId === item.id;
                              const isFav = isBookmarked(item);
                              const hasReasoning = Boolean(item.reasoning?.length);
                              const nativeMeta =
                                !cloudMode && browsingAgent.id === 'opentv-native'
                                  ? nativeModelMetaMap.get(item.id)
                                  : undefined;
                              const isDisabledModel = nativeMeta ? !nativeMeta.available : false;
                              return (
                                <Fragment key={`${browsingAgent.id}:${item.id}`}>
                                  {pinnedItems.length > 0 && (index === 0 || index === pinnedItems.length) && (
                                    <div className="otv-picker-section-label" role="presentation">
                                      {index === 0 ? t.agentPicker.favorites : t.agentPicker.all}
                                    </div>
                                  )}
                                  <div
                                    className="otv-picker-model-row"
                                    data-active={isSelected || undefined}
                                    data-disabled={isDisabledModel || undefined}
                                  >
                                    <Button
                                      variant="plain"
                                      type="button"
                                      role="option"
                                      aria-selected={isSelected}
                                      disabled={isDisabledModel}
                                      data-picker-model={item.id}
                                      data-model={item.id}
                                      className="otv-picker-model-main otv-picker-model-select"
                                      onClick={() => {
                                        if (!isDisabledModel) commitSelection(browsingAgent, item);
                                      }}
                                    >
                                      <span className="otv-picker-row-avatar" aria-hidden="true">
                                        <ModelAvatar
                                          modelId={item.id}
                                          providerId={cloudMode ? cloudProviderMap.get(item.id) : undefined}
                                          fallbackBrand={cloudMode ? undefined : resolveAgentBrandId(browsingAgent)}
                                          size="xs"
                                          preferMark
                                        />
                                      </span>
                                      <span className="otv-picker-model-text">
                                        <strong className="otv-truncate">{item.label}</strong>
                                        {nativeMeta?.priceLabel && !isDisabledModel && (
                                          <span className="otv-picker-tag" data-tone="price">
                                            {nativeMeta.priceLabel}
                                          </span>
                                        )}
                                        {isDisabledModel && (
                                          <span className="otv-picker-tag" data-tone="unavailable">
                                            {t.agentPicker.unavailable}
                                          </span>
                                        )}
                                        {hasReasoning && (
                                          <span
                                            className="otv-picker-tag"
                                            data-tone="reasoning"
                                            title={t.agentPicker.supportsThinking}
                                          >
                                            <RiSparkling2Line size={10} />
                                          </span>
                                        )}
                                      </span>
                                    </Button>
                                    <div className="otv-picker-model-end">
                                      <Button
                                        variant="plain"
                                        disabled={isDisabledModel}
                                        className="otv-picker-fav-btn"
                                        data-favorited={isFav || undefined}
                                        aria-label={
                                          isFav
                                            ? t.agentPicker.removeFavorite
                                            : t.agentPicker.addFavorite
                                        }
                                        title={
                                          isFav
                                            ? t.agentPicker.removeFavorite
                                            : t.agentPicker.addFavorite
                                        }
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          toggleFavorite(browsingAgent.id, item.id);
                                        }}
                                      >
                                        {isFav ? <RiBookmarkFill size={12} /> : <RiBookmarkLine size={12} />}
                                      </Button>
                                      {isSelected && <RiCheckLine size={13} className="otv-picker-check" />}
                                    </div>
                                  </div>
                                </Fragment>
                              );
                            })}

                            {!query && cloudMode && filteredItems.length === 0 && (
                              <div className="otv-picker-unavailable">
                                <p className="otv-picker-muted">{t.agentPicker.noModels}</p>
                              </div>
                            )}

                            {!query && browsingAgent.id === 'opentv-native' && filteredItems.length === 0 && (
                              <div className="otv-picker-unavailable">
                                {modelsLoading ? (
                                  <>
                                    <RiLoader4Line size={14} className="otv-spin" aria-hidden="true" />
                                    <p className="otv-picker-muted">
                                      {isZh ? '正在加载模型…' : 'Loading models…'}
                                    </p>
                                  </>
                                ) : (
                                  <>
                                    <p className="otv-picker-muted">
                                      {isZh
                                        ? '暂无可用模型，请在设置中检查模型配置。'
                                        : 'No models available. Check model settings.'}
                                    </p>
                                    <Button
                                      variant="plain"
                                      type="button"
                                      className="otv-picker-empty-cta"
                                      onClick={() => {
                                        setOpen(false);
                                        openModal('settings', 'models');
                                      }}
                                    >
                                      <RiPlugLine size={12} />
                                      <span>{isZh ? '前往设置配置' : 'Configure in Settings'}</span>
                                    </Button>
                                  </>
                                )}
                              </div>
                            )}

                            {query && !showDefaultRow && filteredItems.length === 0 && (
                              <div className="otv-picker-unavailable">
                                <p className="otv-picker-muted">
                                  {isZh ? '没有匹配的模型' : 'No matching models'}
                                </p>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </>
                  );
                })() : null}
              </div>

              {/* Right column: Thinking / Reasoning level */}
              {thinkingTarget && (
                <div
                  className="otv-picker-thinking-col"
                  aria-label={isZh ? '思考深度' : 'Thinking level'}
                >
                  <div className="otv-picker-thinking-head">
                    <span className="otv-picker-thinking-label">
                      {isZh ? '思考深度' : 'Thinking'}
                    </span>
                    <span
                      className="otv-picker-thinking-model otv-truncate"
                      title={thinkingTarget.model.label}
                    >
                      {thinkingTarget.model.label}
                    </span>
                  </div>
                  <div
                    className="otv-picker-thinking-list"
                    role="listbox"
                    aria-label={isZh ? '思考深度' : 'Thinking level'}
                  >
                    {(['default', ...thinkingTarget.levels] as const).map((level) => {
                      const isLevelActive = thinkingTarget.activeLevel === level;
                      return (
                        <Button
                          key={level}
                          variant="plain"
                          type="button"
                          role="option"
                          aria-selected={isLevelActive}
                          data-active={isLevelActive || undefined}
                          data-picker-thinking={level}
                          className="otv-picker-thinking-option"
                          onClick={() =>
                            commitSelection(thinkingTarget.agent, thinkingTarget.model, level, true)
                          }
                        >
                          <span>{formatReasoningLabel(level, isZh)}</span>
                          {isLevelActive && <RiCheckLine size={13} />}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {!cloudMode && (
              <div className="otv-picker-foot">
                <Button
                  variant="plain"
                  type="button"
                  className="otv-picker-foot-btn"
                  onClick={() => {
                    setOpen(false);
                    openModal('settings', 'local');
                  }}
                >
                  <RiRobot2Line size={13} />
                  <span>{t.agentPicker.manageLocalAgents}</span>
                  <RiArrowRightUpLine size={12} />
                </Button>
              </div>
            )}
          </div>,
          use(PortalContainer) ?? document.body,
        )}
    </div>
  );
});
AgentModelPicker.displayName = 'AgentModelPicker';
