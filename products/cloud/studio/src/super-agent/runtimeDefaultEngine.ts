import { LOCAL_DIRECT_RUNTIME_ID, PILOT_AGENT_ID, PILOT_RUNTIME_ID, type AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import { DESKTOP_LOCAL_RUNTIME_ID } from '../local-agent/desktopLocalAgentRuntime';
import { hostAppAgents, pickDefaultAgent } from '../../../shared/host-default-agent';
import type { AgentChoice, LocalAgent } from '../../../shared/local-agents';
import type { SuperAgentEngine } from '../../../shared/super-agent';

/**
 * The Agent a new conversation should use on one runtime when the user has not picked one: the
 * shared default pick when it runs there, else the saved default, else the launching app's Agent.
 */
export function defaultEngineForRuntime(
  runtime: AgentRuntimeInfo,
  agents: LocalAgent[],
  savedDefault: AgentChoice | null,
  hostAgent: string | null,
): string | undefined {
  const runnableHere = (engine: string | undefined) => (engine && runtime.runnableAgentIds.includes(engine) ? engine : undefined);
  return runnableHere(pickDefaultAgent(agents, savedDefault, hostAgent)?.agent.id)
    ?? runnableHere(savedDefault?.agent)
    ?? (hostAgent ? hostAppAgents[hostAgent]?.engines.find(engine => runnableHere(engine)) : undefined);
}

/**
 * The engine a Bridge or hosted runtime ends up with for a new conversation: the automatic default
 * (unless the user picked one), else the current engine when this runtime can run it, else the
 * first Agent it can run. The selection effect applies it and the auto-send gate waits for it, so
 * a queued turn never leaves with an engine the runtime cannot start.
 */
export function effectiveEngineForRuntime(
  runtime: AgentRuntimeInfo,
  currentEngine: string,
  agents: LocalAgent[],
  savedDefault: AgentChoice | null,
  hostAgent: string | null,
  userPicked: boolean,
): string | undefined {
  const automatic = userPicked ? undefined : defaultEngineForRuntime(runtime, agents, savedDefault, hostAgent);
  if (automatic) return automatic;
  if (runtime.runnableAgentIds.includes(currentEngine)) return currentEngine;
  return runtime.runnableAgentIds[0] ?? runtime.agents[0]?.id;
}

/**
 * The cloud model to preselect for an engine on the Pilot runtime: the user's last pick while the runtime
 * still lists it, else the model Pilot marks as default (OPEND-6233).
 */
export function preferredCloudModel(runtime: AgentRuntimeInfo, engine: string, lastPick: string | null | undefined): string | undefined {
  const models = runtime.agents.find(agent => agent.id === engine)?.models ?? [];
  if (lastPick && models.some(model => model.id === lastPick)) return lastPick;
  return models.find(model => model.default)?.id;
}

export function buildAvailableRuntimes(options: {
  runtimes: AgentRuntimeInfo[] | undefined;
  agents: LocalAgent[];
  isCloudOnly: boolean;
  includeLocalDirectFallback: boolean;
  offlineCloudAgent?: Partial<LocalAgent>;
}): AgentRuntimeInfo[] {
  const { runtimes, agents, isCloudOnly, includeLocalDirectFallback, offlineCloudAgent } = options;
  if (runtimes) {
    return runtimes.map(rt =>
      rt.kind === 'local-direct' && agents.length > 0
        ? {
            ...rt,
            agents,
            runnableAgentIds: agents.filter(a => a.installed && a.auth !== 'signed-out').map(a => a.id),
          }
        : rt,
    );
  }
  if (isCloudOnly && agents.length === 0) {
    return [
      {
        id: PILOT_RUNTIME_ID,
        kind: 'remote-service',
        name: 'Cloud',
        status: 'offline',
        agents: [
          {
            id: PILOT_AGENT_ID,
            label: 'Cloud',
            bin: PILOT_AGENT_ID,
            icon: 'cloud',
            website: '',
            installed: true,
            auth: 'signed-in',
            models: [],
            ...offlineCloudAgent,
          },
        ],
        runnableAgentIds: [],
      },
    ];
  }
  if (!includeLocalDirectFallback) return [];
  return [
    {
      id: LOCAL_DIRECT_RUNTIME_ID,
      kind: 'local-direct',
      name: 'This computer',
      status: 'online',
      agents,
      runnableAgentIds: agents.filter(a => a.installed && a.auth !== 'signed-out').map(a => a.id),
    },
  ];
}

export type RuntimeSelectionUpdate =
  | { type: 'model'; model: string }
  | { type: 'replace'; runtimeId: string; engine: SuperAgentEngine; model: string; reasoning: 'default' };

export function resolveRuntimeSelectionUpdate(options: {
  runtimesDir: { defaultRuntimeId?: string | null; localDirectAvailable?: boolean };
  runtimesLoading?: boolean;
  availableRuntimes: AgentRuntimeInfo[];
  selection: { runtimeId?: string; engine: SuperAgentEngine; model: string };
  agents: LocalAgent[];
  savedDefault: AgentChoice | null;
  hostAgent: string | null;
  userPicked: boolean;
  lastCloudModel: string | null | undefined;
  allowCloudDraftSync: boolean;
  allowCurrentRuntimeCorrection: boolean;
}): RuntimeSelectionUpdate | null {
  const {
    runtimesDir,
    runtimesLoading = false,
    availableRuntimes,
    selection,
    agents,
    savedDefault,
    hostAgent,
    userPicked,
    lastCloudModel,
    allowCloudDraftSync,
    allowCurrentRuntimeCorrection,
  } = options;
  const online = availableRuntimes.filter(item => item.status === 'online');
  if (!online.length) return null;
  // Keep Local Agent available only through deliberate selection: never let a cloud catalog
  // outage (or any automatic default-resolution pass) promote it on the user's behalf.
  const autoSelectable = online.filter(item => item.id !== DESKTOP_LOCAL_RUNTIME_ID);

  const engineFor = (runtime: AgentRuntimeInfo) => effectiveEngineForRuntime(
    runtime, selection.engine, agents, savedDefault, hostAgent, userPicked,
  );

  const current = selection.runtimeId ? online.find(item => item.id === selection.runtimeId) : undefined;
  if (current?.id === PILOT_RUNTIME_ID && !runtimesLoading && allowCloudDraftSync && !userPicked && lastCloudModel !== undefined) {
    // A draft shows the user's last pick, else follows the latest Pilot default until the user picks a model (OPEND-6233).
    const draftModel = preferredCloudModel(current, selection.engine, lastCloudModel);
    if (draftModel && selection.model !== draftModel) {
      return { type: 'model', model: draftModel };
    }
  }
  if (current) {
    if (current.kind === 'local-direct' || !allowCurrentRuntimeCorrection) return null;
    const corrected = engineFor(current);
    if (corrected && corrected !== selection.engine) {
      return { type: 'replace', runtimeId: current.id, engine: corrected, model: 'default', reasoning: 'default' };
    }
    return null;
  }

  const preferred =
    (runtimesDir.defaultRuntimeId && autoSelectable.find(item => item.id === runtimesDir.defaultRuntimeId))
    ?? (!runtimesDir.localDirectAvailable ? autoSelectable.find(item => item.runnableAgentIds.length > 0) ?? autoSelectable[0] : undefined);
  if (!preferred) return null;

  // Wait for the user's last pick (and any in-flight runtime refresh after sign-in) so the picker never stamps a stale guest default (OPEND-6233).
  if (preferred.id === PILOT_RUNTIME_ID && (lastCloudModel === undefined || runtimesLoading)) return null;
  const firstEngine = engineFor(preferred) ?? selection.engine;
  const cloudDefault = preferred.id === PILOT_RUNTIME_ID
    ? preferredCloudModel(preferred, firstEngine, lastCloudModel)
    : undefined;
  return {
    type: 'replace',
    runtimeId: preferred.id,
    engine: firstEngine,
    model: cloudDefault ?? 'default',
    reasoning: 'default',
  };
}
