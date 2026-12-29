import type { StoreApi } from 'zustand';
import type { LocalAgentInfo } from '@shared/types';
import { api, ApiError } from '../api/client';
import { getLocalAgentProbeCopy } from '../i18n/local-agents';
import type { AppState } from './useAppStore';

type InspectHelpers = {
  normalizeAgentId: (id?: string) => string;
  selectableAgents: (agents: LocalAgentInfo[]) => LocalAgentInfo[];
};

const inFlightByStore = new WeakMap<
  StoreApi<AppState>,
  Map<string, { promise: Promise<LocalAgentInfo | null>; controller: AbortController }>
>();

function getInFlight(store: StoreApi<AppState>) {
  let map = inFlightByStore.get(store);
  if (!map) {
    map = new Map();
    inFlightByStore.set(store, map);
  }
  return map;
}

export function runAgentInspect(
  store: StoreApi<AppState>,
  agentId: string,
  helpers: InspectHelpers,
): Promise<LocalAgentInfo | null> {
  const disabled = () => store.getState().runtimeConfig?.killSwitches?.localAgentsAutoDetect === false;
  if (disabled()) return Promise.resolve(null);
  const canonical = helpers.normalizeAgentId(agentId);
  const inFlight = getInFlight(store);
  const existing = inFlight.get(canonical);
  if (existing) return existing.promise;

  const controller = new AbortController();
  const run = (async (): Promise<LocalAgentInfo | null> => {
    try {
      const inspected = await api.inspectAgent(canonical, controller.signal);
      if (disabled()) return null;
      store.setState((state) => {
        const allLocalAgents = state.allLocalAgents.some((a) => a.id === inspected.id)
          ? state.allLocalAgents.map((a) => (a.id === inspected.id ? inspected : a))
          : [...state.allLocalAgents, inspected];
        return {
          localAgents: helpers.selectableAgents(allLocalAgents),
          allLocalAgents,
          customAgents: allLocalAgents.filter((a) => a.isCustom),
        };
      });
      return inspected;
    } catch (err) {
      // The sidecar can reject discovery before the renderer sees the switch.
      if (disabled() || (err instanceof ApiError && err.status === 503)) return null;
      const aborted =
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError');
      const copy = getLocalAgentProbeCopy(store.getState().locale);
      const message = aborted ? copy.cancelled : err instanceof Error ? err.message : copy.failed;
      store.setState((state) => {
        const allLocalAgents = state.allLocalAgents.map((a) =>
          a.id === canonical
            ? {
                ...a,
                probeState: 'failed' as const,
                discoveryError: message,
                checkedAt: new Date().toISOString(),
              }
            : a,
        );
        return {
          localAgents: helpers.selectableAgents(allLocalAgents),
          allLocalAgents,
          customAgents: allLocalAgents.filter((a) => a.isCustom),
        };
      });
      if (!aborted) {
        store.getState().pushToast(message, 'error');
      }
      return null;
    } finally {
      if (inFlight.get(canonical)?.controller === controller) {
        inFlight.delete(canonical);
      }
    }
  })();

  inFlight.set(canonical, { promise: run, controller });
  return run;
}

export function cancelAgentInspect(
  store: StoreApi<AppState>,
  agentId: string,
  normalizeId: (id?: string) => string,
): void {
  const canonical = normalizeId(agentId);
  const active = getInFlight(store).get(canonical);
  if (active && !active.controller.signal.aborted) {
    active.controller.abort();
  }
}

export async function refreshAgents(store: StoreApi<AppState>, selectableAgents: InspectHelpers['selectableAgents'], refresh?: boolean) {
  const disabled = () => store.getState().runtimeConfig.killSwitches?.localAgentsAutoDetect === false;
  if (disabled()) return false;
  const discovered = await api.listLocalAgents(refresh);
  if (disabled()) return false;
  store.setState({
    restoringAgents: false,
    localAgents: selectableAgents(discovered),
    allLocalAgents: discovered,
    customAgents: discovered.filter(a => a.isCustom),
  });
  return true;
}

export async function deleteCustomAgent(store: StoreApi<AppState>, agentId: string) {
  await api.deleteCustomAgent(agentId);
  // The discovery endpoint may be disabled while deletion remains available.
  const keep = (agent: LocalAgentInfo) => !agent.isCustom || agent.id !== agentId;
  store.setState(s => ({ allLocalAgents: s.allLocalAgents.filter(keep), customAgents: s.customAgents.filter(keep) }));
  if (store.getState().runtimeConfig.killSwitches?.localAgentsAutoDetect !== false) await store.getState().refreshAgents(true);
}

export async function addCustomAgentModel(store: StoreApi<AppState>, agentId: string, modelId: string) {
  const trimmed = modelId.trim();
  if (!trimmed) return;
  const prevMap = store.getState().userSettings.customAgentModels ?? {};
  const prevList = prevMap[agentId] ?? [];
  if (prevList.includes(trimmed)) return;
  await store.getState().updateUserSettings({
    customAgentModels: { ...prevMap, [agentId]: [...prevList, trimmed] },
  });
  if (store.getState().runtimeConfig.killSwitches?.localAgentsAutoDetect !== false) await store.getState().refreshAgents(true);
}
