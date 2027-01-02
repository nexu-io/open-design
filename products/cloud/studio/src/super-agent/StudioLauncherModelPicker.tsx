import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PILOT_AGENT_ID, PILOT_RUNTIME_ID, type AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { pickDefaultAgent } from '../../../shared/host-default-agent';
import type { LocalAgent } from '../../../shared/local-agents';
import type { SuperAgentEngine } from '../../../shared/super-agent';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import { useI18n } from '../i18n/I18n';
import { trackV2ElementClicked } from '../motion/trackingV2';
import { openAgentRuntimesSettings, useAgentRuntimes } from '../motion/useAgentRuntimes';
import { openAgentSettings, useLocalAgents } from '../motion/useLocalAgents';
import { useV2RouteContext } from '../router/V2RouteContext';
import { useExternalAgentSetupAvailable } from '../utils/cloudFeatures';
import { useCloudAccountEpoch, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { loadLastCloudModel, saveLastCloudModel } from '../utils/superAgentPreferences';
import { AgentModelPicker, type EngineChoice } from './AgentModelPicker';
import { useDesktopLocalAgent } from '../local-agent/desktopLocalAgentClient';
import {
  buildDesktopLocalRuntime,
  clearRememberedComposerSelection,
  isDesktopLocalRuntimeId,
  normalizeDesktopLocalProviderId,
  readCachedLastCloudModelHint,
  readRememberedComposerSelection,
  resolveRememberedDesktopLocalSelection,
  saveRememberedComposerSelection,
  subscribeRememberedComposerSelection,
  writeCachedLastCloudModelHint,
  type RememberedComposerSelection,
} from '../local-agent/desktopLocalAgentRuntime';
import { trackLocalAgentRuntimeSelect } from '../local-agent/localAgentTracking';
import type { AgentSelection } from './ConversationStream';
import { buildAvailableRuntimes, preferredCloudModel, resolveRuntimeSelectionUpdate } from './runtimeDefaultEngine';
import './agentModelPicker.css';
import './modelPickerSearch.css';

export type LauncherAgentSelection = NonNullable<SuperAgentHandoffPayload['agentSelection']>;

export function StudioLauncherModelPicker({
  active,
  disabled,
  studioId = 'super_agent',
  onSelectionChange,
  onGuestPick,
}: {
  active: boolean;
  disabled?: boolean;
  studioId?: 'super_agent' | 'game' | 'motion' | 'design' | 'odi';
  onSelectionChange: (selection: LauncherAgentSelection | null) => void;
  onGuestPick?: (entryId: string) => void;
}) {
  const { t } = useI18n();
  const routeCtx = useV2RouteContext({ page: 'studio', studio: studioId });
  const cloudGuest = useIsKnownCloudGuest();
  const cloudAccountEpoch = useCloudAccountEpoch();
  const externalAgentSetup = useExternalAgentSetupAvailable();
  const isOdi = studioId === 'odi';
  const isCloudOnly = isOdi || !externalAgentSetup;

  const { data: runtimesDir, loading: runtimesLoading, refresh: refreshRuntimes } = useAgentRuntimes();
  const { data: agentDir } = useLocalAgents({ enabled: !isOdi });
  const desktopLocal = useDesktopLocalAgent();
  const agents = useMemo(() => agentDir?.agents ?? [], [agentDir]);

  const [open, setOpen] = useState(false);
  const resolveRemembered = useCallback((saved: RememberedComposerSelection | null): AgentSelection | null => {
    if (isOdi || !saved) return null;
    if (isDesktopLocalRuntimeId(saved.runtimeId)) {
      if (!desktopLocal.available && !desktopLocal.connecting) return null;
      return resolveRememberedDesktopLocalSelection(saved, desktopLocal.snapshot) ?? saved;
    }
    if (saved.runtimeId === PILOT_RUNTIME_ID) {
      if (cloudGuest) return null;
      return saved;
    }
    if (isCloudOnly) return null;
    return saved;
  }, [isOdi, desktopLocal.available, desktopLocal.connecting, desktopLocal.snapshot, cloudGuest, isCloudOnly]);

  // Initial state snapshot on mount only — subsequent updates are driven by effects & user picks.
  const [initialBootstrap] = useState(() => {
    const remembered = resolveRemembered(readRememberedComposerSelection());
    if (remembered) {
      return { selection: remembered, userPicked: true };
    }
    const cachedCloudModel = cloudGuest ? null : readCachedLastCloudModelHint(cloudAccountEpoch);
    const warmPilot = runtimesDir?.runtimes.find(rt => rt.id === PILOT_RUNTIME_ID && rt.status === 'online');
    if (warmPilot && (isCloudOnly || runtimesDir?.defaultRuntimeId === PILOT_RUNTIME_ID || !runtimesDir?.localDirectAvailable)) {
      const model = preferredCloudModel(warmPilot, PILOT_AGENT_ID, cachedCloudModel) ?? 'default';
      return {
        selection: { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model, reasoning: 'default' } satisfies AgentSelection,
        userPicked: false,
      };
    }
    return {
      selection: (isCloudOnly
        ? { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'default', reasoning: 'default' }
        : { engine: 'antigravity', model: 'default', reasoning: 'default' }) satisfies AgentSelection,
      userPicked: false,
    };
  });

  const [selection, setSelection] = useState<AgentSelection>(() => initialBootstrap.selection);
  const [browsingEngine, setBrowsingEngine] = useState<SuperAgentEngine>(selection.engine);
  const userPickedRef = useRef(initialBootstrap.userPicked);
  const [userPicked, setUserPicked] = useState(initialBootstrap.userPicked);
  const [lastCloudModel, setLastCloudModel] = useState<string | null | undefined>(() =>
    cloudGuest ? null : readCachedLastCloudModelHint(cloudAccountEpoch),
  );
  const lastCloudModelRequestedRef = useRef(false);
  const lastCloudModelEpochRef = useRef(cloudAccountEpoch);

  const availableRuntimes = useMemo<AgentRuntimeInfo[]>(() => {
    const base = buildAvailableRuntimes({
      // Odi accepts a cloud model ID, without an engine or reasoning override.
      runtimes: isOdi
        ? runtimesDir?.runtimes.filter(runtime => runtime.id === PILOT_RUNTIME_ID)
        : runtimesDir?.runtimes,
      agents,
      isCloudOnly,
      includeLocalDirectFallback: false,
      offlineCloudAgent: {
        installed: false,
        auth: 'unknown',
      },
    });
    if (!isOdi && desktopLocal.available && desktopLocal.snapshot) {
      return [...base, buildDesktopLocalRuntime(desktopLocal.snapshot)];
    }
    return base;
  }, [runtimesDir, agents, isCloudOnly, isOdi, desktopLocal.available, desktopLocal.snapshot]);

  const pilotOnline = availableRuntimes.some(item => item.id === PILOT_RUNTIME_ID && item.status === 'online');

  useEffect(() => {
    if (lastCloudModelEpochRef.current === cloudAccountEpoch) return;
    lastCloudModelEpochRef.current = cloudAccountEpoch;
    lastCloudModelRequestedRef.current = false;
    setLastCloudModel(undefined);
    if (!isOdi && isDesktopLocalRuntimeId(selection.runtimeId)) {
      return;
    }
    if (!isOdi) {
      clearRememberedComposerSelection({ keepDesktopLocal: true });
    }
    userPickedRef.current = false;
    setUserPicked(false);
  }, [cloudAccountEpoch, isOdi, selection.runtimeId]);

  // Keep studio launcher pickers synchronized with explicit choices made in other studios.
  useEffect(() => {
    if (isOdi) return;
    return subscribeRememberedComposerSelection(next => {
      if (!next) {
        if (!isDesktopLocalRuntimeId(selection.runtimeId)) {
          userPickedRef.current = false;
          setUserPicked(false);
        }
        return;
      }
      const resolved = resolveRemembered(next);
      if (!resolved) return;
      userPickedRef.current = true;
      setUserPicked(true);
      setSelection(prev =>
        prev.runtimeId === resolved.runtimeId
        && prev.engine === resolved.engine
        && prev.model === resolved.model
        && prev.reasoning === resolved.reasoning
          ? prev
          : resolved,
      );
    });
  }, [isOdi, resolveRemembered, selection.runtimeId]);

  // Restore saved Desktop Local Agent selection on cold daemon boot, or fall back if daemon is unavailable.
  useEffect(() => {
    if (isOdi) return;
    if (desktopLocal.available && desktopLocal.snapshot) {
      const saved = readRememberedComposerSelection();
      if (saved && isDesktopLocalRuntimeId(saved.runtimeId) && (!userPickedRef.current || isDesktopLocalRuntimeId(selection.runtimeId))) {
        const resolved = resolveRememberedDesktopLocalSelection(saved, desktopLocal.snapshot);
        if (resolved) {
          userPickedRef.current = true;
          setUserPicked(true);
          setSelection(prev =>
            prev.runtimeId === resolved.runtimeId
            && prev.engine === resolved.engine
            && prev.model === resolved.model
            && prev.reasoning === resolved.reasoning
              ? prev
              : resolved,
          );
        }
      }
      return;
    }
    if (!desktopLocal.available && !desktopLocal.connecting && isDesktopLocalRuntimeId(selection.runtimeId)) {
      userPickedRef.current = false;
      setUserPicked(false);
      setSelection(
        isCloudOnly
          ? { runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'default', reasoning: 'default' }
          : { engine: 'antigravity', model: 'default', reasoning: 'default' },
      );
    }
  }, [isOdi, desktopLocal.available, desktopLocal.connecting, desktopLocal.snapshot, isCloudOnly, selection.runtimeId]);

  useEffect(() => {
    if (!active || !pilotOnline) return;
    if (cloudGuest) {
      setLastCloudModel(current => (current === undefined ? null : current));
      return;
    }
    if (lastCloudModelRequestedRef.current) return;
    lastCloudModelRequestedRef.current = true;
    let mounted = true;
    let settled = false;
    void loadLastCloudModel().then(value => {
      settled = true;
      writeCachedLastCloudModelHint(cloudAccountEpoch, value);
      if (!mounted) return;
      setLastCloudModel(current => (userPickedRef.current ? current : value));
    });
    return () => {
      mounted = false;
      if (!settled) lastCloudModelRequestedRef.current = false;
    };
  }, [active, pilotOnline, cloudGuest, cloudAccountEpoch]);

  // Sync local-direct default agent when no cloud runtime overrides it.
  useEffect(() => {
    if (!agentDir || !agents.length || userPickedRef.current) return;
    const def = agentDir.default;
    if (def && agents.some(item => item.id === def.agent && item.installed && item.auth !== 'signed-out')) {
      setSelection(prev => (
        prev.runtimeId === PILOT_RUNTIME_ID || isDesktopLocalRuntimeId(prev.runtimeId)
          ? prev
          : {
              ...prev,
              engine: def.agent,
              model: def.model?.trim() ? def.model : 'default',
              reasoning: def.reasoning?.trim() ? def.reasoning : 'default',
            }
      ));
      return;
    }
    const preferred = pickDefaultAgent(agents, null, null)?.agent;
    if (preferred) {
      setSelection(prev => (
        prev.runtimeId === PILOT_RUNTIME_ID || isDesktopLocalRuntimeId(prev.runtimeId) || (prev.engine === preferred.id && prev.model === 'default')
          ? prev
          : { ...prev, engine: preferred.id, model: 'default', reasoning: 'default' }
      ));
    }
  }, [agentDir, agents]);

  // Resolve preferred online runtime + cloud model once runtimes load.
  useEffect(() => {
    if (!runtimesDir || isDesktopLocalRuntimeId(selection.runtimeId)) return;
    const update = resolveRuntimeSelectionUpdate({
      runtimesDir,
      runtimesLoading,
      availableRuntimes,
      selection: { runtimeId: selection.runtimeId, engine: selection.engine, model: selection.model },
      agents,
      savedDefault: agentDir?.default ?? null,
      hostAgent: null,
      userPicked: userPickedRef.current,
      lastCloudModel,
      allowCloudDraftSync: true,
      allowCurrentRuntimeCorrection: true,
    });
    if (!update) return;
    if (update.type === 'model') {
      setSelection(prev => ({ ...prev, model: update.model }));
      return;
    }
    setSelection({
      runtimeId: update.runtimeId,
      engine: update.engine,
      model: update.model,
      reasoning: update.reasoning,
    });
  }, [runtimesDir, runtimesLoading, availableRuntimes, selection.runtimeId, selection.engine, selection.model, agentDir, agents, lastCloudModel]);

  useEffect(() => {
    setBrowsingEngine(selection.engine);
  }, [selection.engine]);

  const activeRuntime = useMemo(() => {
    if (!availableRuntimes.length) return undefined;
    const selected = selection.runtimeId ? availableRuntimes.find(rt => rt.id === selection.runtimeId) : undefined;
    if (selected) return selected;
    const defaultRuntime = runtimesDir?.defaultRuntimeId
      ? availableRuntimes.find(rt => rt.id === runtimesDir.defaultRuntimeId && !isDesktopLocalRuntimeId(rt.id))
      : undefined;
    if (defaultRuntime) return defaultRuntime;
    return availableRuntimes.find(rt => rt.status === 'online' && !isDesktopLocalRuntimeId(rt.id))
      ?? availableRuntimes.find(rt => !isDesktopLocalRuntimeId(rt.id));
  }, [availableRuntimes, selection.runtimeId, runtimesDir?.defaultRuntimeId]);

  const effectiveAgents = useMemo<LocalAgent[]>(() => {
    if (isOdi) return (activeRuntime?.agents ?? []).map(agent => ({
      ...agent,
      models: agent.models.map(model => ({ ...model, reasoning: [] })),
    }));
    if (activeRuntime && activeRuntime.agents.length > 0) return activeRuntime.agents;
    return agents;
  }, [activeRuntime, agents, isOdi]);

  const activeAgent = useMemo(
    () => effectiveAgents.find(item => item.id === selection.engine),
    [effectiveAgents, selection.engine],
  );

  const runtimeOnline = activeRuntime ? activeRuntime.status === 'online' : agents.some(item => item.installed && item.auth !== 'signed-out');
  const cloud = !isDesktopLocalRuntimeId(activeRuntime?.id) && (activeRuntime?.kind === 'remote-service' || isCloudOnly);

  const engineChoices = useMemo<EngineChoice[]>(() => {
    if (isDesktopLocalRuntimeId(activeRuntime?.id)) {
      return effectiveAgents.map(agent => ({
        id: agent.id as SuperAgentEngine,
        label: agent.label,
        agent,
        ready: Boolean(runtimeOnline && agent.installed && agent.auth !== 'signed-out'),
      }));
    }
    if (cloud) {
      if (effectiveAgents.length === 0) {
        return [{
          id: PILOT_AGENT_ID as SuperAgentEngine,
          label: t('Cloud models'),
          agent: undefined,
          ready: false,
        }];
      }
      return effectiveAgents.map(agent => ({
        id: agent.id as SuperAgentEngine,
        label: agent.label,
        agent,
        ready: Boolean(runtimeOnline && agent.installed && agent.auth !== 'signed-out'),
      }));
    }
    const installed = effectiveAgents.filter(item => item.installed || item.id === selection.engine);
    const list = installed.length > 0
      ? installed
      : effectiveAgents.filter(item => item.id === 'codex' || item.id === 'claude');
    if (list.length === 0) {
      return [
        { id: 'codex', label: 'Codex', agent: undefined, ready: false },
        { id: 'claude', label: 'Claude Code', agent: undefined, ready: false },
      ];
    }
    return list.map(agent => ({
      id: agent.id as SuperAgentEngine,
      label: agent.label,
      agent,
      ready: Boolean(runtimeOnline && agent.installed && agent.auth !== 'signed-out'),
    }));
  }, [activeRuntime?.id, cloud, effectiveAgents, runtimeOnline, selection.engine, t]);

  const runnableCount = engineChoices.filter(item => item.ready).length;
  const noRunnableAgent = !cloud && Boolean(agentDir) && runnableCount === 0;

  useEffect(() => {
    // Odi sends turns directly, so it also needs the restored selection shown in the trigger.
    if (isOdi) {
      const available = pilotOnline && !cloudGuest && activeAgent?.models.some(model => model.id === selection.model);
      if (pilotOnline && !cloudGuest && !runtimesLoading && selection.model !== 'default' && !available) {
        // A retired pick should follow Pilot defaults again without overwriting the saved preference.
        userPickedRef.current = false;
        setUserPicked(false);
        setLastCloudModel(null);
        setSelection(prev => ({ ...prev, model: activeAgent?.models.find(model => model.default)?.id ?? 'default' }));
      }
      onSelectionChange(available && selection.model !== 'default' ? selection : null);
      return;
    }
    if (!userPicked) {
      onSelectionChange(null);
      return;
    }
    onSelectionChange(selection);
  }, [isOdi, pilotOnline, cloudGuest, runtimesLoading, activeAgent, userPicked, selection, onSelectionChange]);

  const handleChangeSelection = useCallback((next: AgentSelection) => {
    userPickedRef.current = true;
    setUserPicked(true);
    if (isDesktopLocalRuntimeId(next.runtimeId)) {
      const nextProvider = normalizeDesktopLocalProviderId(next.engine);
      const changedLocalProvider =
        !isDesktopLocalRuntimeId(selection.runtimeId) ||
        normalizeDesktopLocalProviderId(selection.engine) !== nextProvider;
      if (changedLocalProvider) {
        trackLocalAgentRuntimeSelect(nextProvider, {
          page: routeCtx.page,
          scene: routeCtx.scene,
          studio: studioId,
        });
      }
    } else {
      const modelOption = sanitizeSnakeEnum(next.model);
      trackV2ElementClicked(
        {
          page: routeCtx.page,
          ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
          area: 'composer',
          element: 'filter',
          ...(modelOption ? { option_value: modelOption } : {}),
        },
        { studio: studioId },
      );
    }
    const isPilotPick = (next.runtimeId ?? selection.runtimeId) === PILOT_RUNTIME_ID && next.model !== 'default';
    if (isPilotPick && next.model !== lastCloudModel) {
      setLastCloudModel(next.model);
      writeCachedLastCloudModelHint(cloudAccountEpoch, next.model);
      saveLastCloudModel(next.model);
    }
    if (!isOdi) {
      saveRememberedComposerSelection(next);
    }
    setSelection(next);
  }, [selection.runtimeId, selection.engine, lastCloudModel, cloudAccountEpoch, isOdi, routeCtx.page, routeCtx.scene, studioId]);

  return (
    <AgentModelPicker
      studioId={studioId}
      open={open}
      onOpenChange={setOpen}
      disabled={disabled}
      compact
      side="top"
      selection={selection}
      activeAgent={activeAgent}
      activeRuntime={activeRuntime}
      runtimes={availableRuntimes}
      runtimeOnline={runtimeOnline}
      runtimesLoading={runtimesLoading}
      onRefreshRuntimes={() => refreshRuntimes({ force: true })}
      engineChoices={engineChoices}
      onGuestPick={cloudGuest ? onGuestPick : undefined}
      noRunnableAgent={noRunnableAgent}
      browsingEngine={browsingEngine}
      inspectingEngine={null}
      onBrowseEngine={setBrowsingEngine}
      onChangeSelection={handleChangeSelection}
      onOpenRuntimeSettings={openAgentRuntimesSettings}
      onOpenAgentSettings={openAgentSettings}
    />
  );
}
