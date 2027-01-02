import { getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, getPrivateUserLeaveEpoch, isCurrentPrivateStorageEpoch } from '../motion/swrCache';
import { isVerifiedPrivateWorkspace, readPrivateView } from '../motion/privateSession';
import { isDeferredP2Error } from '../motion/p2Deferred';
import { useCallback, useEffect, useInsertionEffect, useMemo, useRef, useState } from 'react';
import {
  findScenario,
  scenarioDefinitions,
  type ScenarioDefinition,
  type ScenarioId,
  type ScenarioStepDefinition,
} from '../../../shared/scenarios';
import type {
  ScenarioCommand,
  ScenarioRun,
  ScenarioStepState,
} from '../../../shared/scenario-runs';
import { ScenarioApiError, scenarioClient, scenarioRequest } from './scenarioClient';
import type { BriefSaveRef, ScenarioRunApi } from './stepContract';
import type { useToast } from '../hooks/useToast';

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
const POLL_INTERVAL_MS = 2500;

const COMMANDS_WITHOUT_REVISION = new Set<ScenarioCommand>([
  'catalog',
  'list',
  'get',
  'create',
  'sync',
  'export',
]);

export function makeScenarioRequestId(prefix = 'sc'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`.slice(0, 96);
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`.slice(0, 96);
}

export function countPendingJobs(run: ScenarioRun | null): number {
  if (!run) return 0;
  let total = 0;
  for (const step of Object.values(run.steps)) {
    for (const iteration of step.iterations) {
      if (iteration.job && (iteration.job.state === 'queued' || iteration.job.state === 'running' || iteration.job.state === 'cancelling')) {
        total += 1;
      }
    }
  }
  return total;
}

export function countStepPendingJobs(state: ScenarioStepState | undefined): number {
  if (!state) return 0;
  let total = 0;
  for (const iteration of state.iterations) {
    if (iteration.job && (iteration.job.state === 'queued' || iteration.job.state === 'running' || iteration.job.state === 'cancelling')) {
      total += 1;
    }
  }
  return total;
}

export function emptyStepState(step: ScenarioStepDefinition): ScenarioStepState {
  return {
    stepId: step.id,
    status: step.type === 'brief' ? 'in-progress' : 'todo',
    iterations: [],
    activeIterationId: null,
    bindings: {},
    draft: {},
    links: {},
  };
}

export type UseScenarioRunOptions = {
  scenarioId: ScenarioId;
  runId: string | null;
  active: boolean;
  locale: string;
  t: (message: string, values?: Record<string, string | number>) => string;
  onRunCreated: (runId: string, replace?: boolean) => void;
  onToast: Pick<ReturnType<typeof useToast>, 'showToast'>['showToast'];
  onNewPoolItems?: (ids: string[]) => void;
  briefSaveRef?: BriefSaveRef;
  resumeLatest?: boolean;
  onWorkspaceRun?: () => void;
};

export type UseScenarioRunResult = ScenarioRunApi & {
  scenario: ScenarioDefinition;
  run: ScenarioRun | null;
  loading: boolean;
  deferred: boolean;
  error: string | null;
  pendingJobs: number;
  sameWorkspace: () => boolean;
  isOtherWorkspace: () => boolean;
  startNewRun: (options?: { brief?: Record<string, string> }) => Promise<ScenarioRun>;
  reload: () => void;
};

function stableArgsSignature(command: ScenarioCommand, args: Record<string, unknown>): string {
  const filtered: Record<string, unknown> = {};
  for (const key of Object.keys(args).sort()) {
    if (key === 'runId' || key === 'expectedRevision' || key === 'requestId') continue;
    filtered[key] = args[key];
  }
  return `${command}:${JSON.stringify(filtered)}`;
}

export function useScenarioRun({
  scenarioId,
  runId,
  active,
  locale,
  t,
  onRunCreated,
  onToast,
  onNewPoolItems,
  briefSaveRef,
  resumeLatest = true,
  onWorkspaceRun,
}: UseScenarioRunOptions): UseScenarioRunResult {
  const scenario = useMemo(
    () => findScenario(scenarioId) ?? scenarioDefinitions[0],
    [scenarioId],
  );

  const [run, setRunState] = useState<ScenarioRun | null>(null);
  const [loading, setLoading] = useState(Boolean(runId) || resumeLatest);
  const [deferred, setDeferred] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [reloadToken, setReloadToken] = useState(0);

  const runRef = useRef<ScenarioRun | null>(null);
  const mountedRef = useRef(true);
  const ownerEpoch = useRef(getPrivateAccountLeaveEpoch());
  const userEpoch = useRef(getPrivateUserLeaveEpoch());
  const account = useRef(readPrivateView());
  if (account.current.owner === undefined && ownerEpoch.current === getPrivateAccountLeaveEpoch()) {
    account.current = readPrivateView();
  }
  // Guest sign-in can keep the editor, but a queued write still belongs to its original session.
  const storageEpoch = getPrivateStorageEpoch();
  const sameWorkspace = useCallback(() => {
    const { owner, revision, masked } = readPrivateView();
    if (masked || revision !== account.current.revision || userEpoch.current !== getPrivateUserLeaveEpoch()) return false;
    if (account.current.owner && account.current.owner !== owner) return false;
    // A verified return permits fresh edits. A storage marker alone cannot.
    return ownerEpoch.current === getPrivateAccountLeaveEpoch() || (!!account.current.owner && isVerifiedPrivateWorkspace());
  }, []);
  const isCurrentOwner = useCallback(() =>
    sameWorkspace() && isCurrentPrivateStorageEpoch(storageEpoch), [sameWorkspace, storageEpoch]);
  const isOtherWorkspace = useCallback(() => {
    const { owner, revision } = readPrivateView();
    return !!account.current.owner && account.current.owner !== owner && revision === account.current.revision
      && userEpoch.current === getPrivateUserLeaveEpoch() && isVerifiedPrivateWorkspace() && isCurrentPrivateStorageEpoch(storageEpoch);
  }, [storageEpoch]);
  const assertOwner = useCallback(() => {
    if (!isCurrentOwner()) throw new DOMException('The active workspace changed.', 'AbortError');
  }, [isCurrentOwner]);
  const ensurePromiseRef = useRef<Promise<ScenarioRun> | null>(null);
  const newRunPromiseRef = useRef<Promise<ScenarioRun> | null>(null);
  const createRequestIdRef = useRef<string>(makeScenarioRequestId('create'));
  const intentRequestsRef = useRef<Map<string, { requestId: string; signature: string }>>(new Map());
  const busyCountsRef = useRef<Map<string, number>>(new Map());
  const syncInFlightRef = useRef(false);
  const refreshPromiseRef = useRef<Promise<void> | null>(null);

  const onWorkspaceRunRef = useRef(onWorkspaceRun);
  onWorkspaceRunRef.current = onWorkspaceRun;
  const onRunCreatedRef = useRef(onRunCreated);
  onRunCreatedRef.current = onRunCreated;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const onNewPoolItemsRef = useRef(onNewPoolItems);
  onNewPoolItemsRef.current = onNewPoolItems;
  const tRef = useRef(t);
  tRef.current = t;

  // Activity disconnects passive effects during verification, but the editor still owns pending results.
  useInsertionEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyRun = useCallback((next: ScenarioRun | null, detectNewPool = false) => {
    const prev = runRef.current;
    if (detectNewPool && prev && next && prev.id === next.id) {
      for (const [stepId, state] of Object.entries(next.steps)) {
        const current = state.iterations.find(item => item.id === state.activeIterationId) ?? state.iterations.at(-1);
        if (current?.job?.state !== 'failed') continue;
        const previous = prev.steps[stepId]?.iterations.find(item => item.id === current.id);
        if (previous?.job?.state !== 'failed') onToastRef.current(current.job.error || tRef.current('Generation failed.'), 'error', 'feedback');
      }
      const prevIds = new Set(prev.pool.map(item => item.id));
      const added = next.pool.filter(item => !prevIds.has(item.id)).map(item => item.id);
      if (added.length > 0) {
        onNewPoolItemsRef.current?.(added);
      }
    }
    runRef.current = next;
    if (mountedRef.current) {
      setRunState(next);
    }
  }, []);

  const beginBusy = useCallback((intent: string) => {
    const nextCount = (busyCountsRef.current.get(intent) ?? 0) + 1;
    busyCountsRef.current.set(intent, nextCount);
    if (mountedRef.current) {
      setBusy(new Set(busyCountsRef.current.keys()));
    }
  }, []);

  const endBusy = useCallback((intent: string) => {
    const currentCount = busyCountsRef.current.get(intent) ?? 0;
    if (currentCount <= 1) {
      busyCountsRef.current.delete(intent);
    } else {
      busyCountsRef.current.set(intent, currentCount - 1);
    }
    if (mountedRef.current) {
      setBusy(new Set(busyCountsRef.current.keys()));
    }
  }, []);

  // Reset per-scenario draft request state when switching scenarios.
  useInsertionEffect(() => {
    createRequestIdRef.current = makeScenarioRequestId('create');
    intentRequestsRef.current.clear();
    ensurePromiseRef.current = null;
  }, [scenarioId]);

  const startNewRun = useCallback((options?: { brief?: Record<string, string> }): Promise<ScenarioRun> => {
    if (newRunPromiseRef.current) return newRunPromiseRef.current;
    const intent = 'create-new-run';
    beginBusy(intent);
    const create = async () => {
      // Only a new blank draft can start outside the retained editor's workspace.
      const fresh = !options?.brief && isOtherWorkspace();
      if (!fresh) {
        assertOwner();
        await briefSaveRef?.current?.();
        assertOwner();
      }
      const res = await scenarioClient.create({
        requestId: makeScenarioRequestId('new'),
        ...(options?.brief ? { brief: options.brief } : {}),
        scenarioId,
        locale,
      });
      if (fresh) {
        if (!isOtherWorkspace()) throw new DOMException('The active workspace changed.', 'AbortError');
        onRunCreatedRef.current(res.run.id, false);
        return res.run;
      }
      assertOwner();
      createRequestIdRef.current = makeScenarioRequestId('create');
      intentRequestsRef.current.clear();
      ensurePromiseRef.current = null;
      applyRun(res.run, false);
      setError(null);
      onRunCreatedRef.current(res.run.id, false);
      return res.run;
    };
    newRunPromiseRef.current = create().finally(() => {
      newRunPromiseRef.current = null;
      endBusy(intent);
    });
    return newRunPromiseRef.current;
  }, [applyRun, assertOwner, beginBusy, endBusy, briefSaveRef, isOtherWorkspace, locale, scenarioId]);

  const startNewRunRef = useRef(startNewRun);
  startNewRunRef.current = startNewRun;

  // The first successful load binds the editor. Opening a different workspace's run
  // needs a new editor so the old form cannot flush into it.
  const workspaceBound = useRef(false);
  const leaveWorkspaceDraft = useCallback((nextRunId: string | null) => {
    if (!workspaceBound.current) {
      workspaceBound.current = true;
      account.current = readPrivateView();
      ownerEpoch.current = getPrivateAccountLeaveEpoch();
    }
    if (sameWorkspace() || (runRef.current?.id ?? null) === nextRunId) return false;
    onWorkspaceRunRef.current?.();
    return true;
  }, [sameWorkspace]);

  // Reconnecting Activity must not replace an unsaved blank form with the latest run.
  const loadedRef = useRef<string | null>(null);
  useEffect(() => {
    const key = JSON.stringify([scenarioId, runId, resumeLatest, reloadToken]);
    if (loadedRef.current === key) return;
    loadedRef.current = null;
    if (!runId && !resumeLatest) {
      if (leaveWorkspaceDraft(null)) return;
      loadedRef.current = key;
      applyRun(null, false);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;

    // Skip redundant fetch if the requested runId is already loaded for this scenario.
    if (runId && runRef.current && runRef.current.id === runId && runRef.current.scenarioId === scenarioId && reloadToken === 0) {
      setLoading(false);
      setError(null);
      return;
    }

    async function load() {
      setLoading(true);
      setError(null);
      try {
        if (runId) {
          const res = await scenarioClient.get(runId);
          if (cancelled || leaveWorkspaceDraft(runId)) return;
          loadedRef.current = key;
          applyRun(res.run, false);
          setLoading(false);
          return;
        }

        // No runId: check latest non-archived run within 14 days.
        const listed = await scenarioClient.list({ scenarioId, limit: 1 });
        if (cancelled) return;
        const latest = listed.runs[0];
        if (latest && latest.archivedAt === null && Date.now() - latest.updatedAt <= FOURTEEN_DAYS_MS) {
          const res = await scenarioClient.get(latest.id);
          if (cancelled || leaveWorkspaceDraft(runId)) return;
          loadedRef.current = key;
          applyRun(res.run, false);
          setLoading(false);
          onRunCreatedRef.current(res.run.id, true);
          onToastRef.current(
            tRef.current('Resumed your latest draft'),
            'info',
            'feedback',
            {
              key: `scenario-resumed-${res.run.id}`,
              label: tRef.current('New draft'),
              onClick: async () => {
                try {
                  await startNewRunRef.current();
                } catch (error) {
                  if (!(error instanceof ScenarioApiError && error.code === 'SCENARIO_CONFLICT')) {
                    onToastRef.current(tRef.current('Could not start a new draft'), 'error', 'feedback');
                  }
                }
              },
            },
          );
          return;
        }

        if (leaveWorkspaceDraft(null)) return;
        loadedRef.current = key;
        // Draft mode: run stays null until first mutation.
        applyRun(null, false);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        if (isDeferredP2Error(err)) {
          setDeferred(true);
          setError(null);
          setLoading(false);
          return;
        }
        const message = err instanceof Error ? err.message : tRef.current('Could not load workflow');
        setDeferred(false);
        setError(message);
        setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [applyRun, leaveWorkspaceDraft, reloadToken, resumeLatest, runId, scenarioId]);

  const ensureRun = useCallback(async (): Promise<ScenarioRun> => {
    assertOwner();
    if (runRef.current && runRef.current.scenarioId === scenarioId) {
      return runRef.current;
    }
    if (ensurePromiseRef.current) {
      return ensurePromiseRef.current;
    }
    const promise = (async () => {
      beginBusy('ensure-run');
      try {
        const res = await scenarioClient.create({
          requestId: createRequestIdRef.current,
          scenarioId,
          locale,
        });
        assertOwner();
        applyRun(res.run, false);
        onRunCreatedRef.current(res.run.id, true);
        return res.run;
      } finally {
        ensurePromiseRef.current = null;
        endBusy('ensure-run');
      }
    })();
    ensurePromiseRef.current = promise;
    return promise;
  }, [applyRun, assertOwner, beginBusy, endBusy, locale, scenarioId]);

  const refresh = useCallback((options?: { throwOnError?: boolean }): Promise<void> => {
    if (refreshPromiseRef.current) {
      // fail-open: Passive refresh suppresses background read errors.
      return options?.throwOnError ? refreshPromiseRef.current : refreshPromiseRef.current.catch(() => {});
    }
    const current = runRef.current;
    if (!current || !isCurrentOwner()) return Promise.resolve();
    const promise = (async () => {
      try {
        const hasPending = countPendingJobs(current) > 0;
        const res = hasPending ? await scenarioClient.sync(current.id) : await scenarioClient.get(current.id);
        if (!mountedRef.current || !isCurrentOwner()) return;
        if (runRef.current?.id === res.run.id && res.run.revision >= runRef.current.revision) {
          applyRun(res.run, true);
        }
      } finally {
        refreshPromiseRef.current = null;
      }
    })();
    refreshPromiseRef.current = promise;
    // fail-open: Passive refresh stays quiet; task reconciliation sets throwOnError to surface failed reads.
    return options?.throwOnError ? promise : promise.catch(() => {});
  }, [applyRun, isCurrentOwner]);

  const mutate = useCallback(
    async <T = { run: ScenarioRun }>(
      intent: string,
      command: ScenarioCommand,
      args: Record<string, unknown> = {},
    ): Promise<T> => {
      beginBusy(intent);
      try {
        const current = await ensureRun();
        assertOwner();
        // Navigation flushes the brief, but must stop a pending pool import.
        if (command === 'add_pool' && !mountedRef.current) throw new DOMException('The editor closed.', 'AbortError');
        const signature = stableArgsSignature(command, args);
        let requestId = typeof args.requestId === 'string' && args.requestId ? args.requestId : '';
        if (!requestId) {
          const existing = intentRequestsRef.current.get(intent);
          if (existing && existing.signature === signature) {
            requestId = existing.requestId;
          } else {
            requestId = makeScenarioRequestId('mut');
            intentRequestsRef.current.set(intent, { requestId, signature });
          }
        }

        const payload: Record<string, unknown> = {
          ...args,
          runId: current.id,
          requestId,
        };
        if (!COMMANDS_WITHOUT_REVISION.has(command) && payload.expectedRevision === undefined) {
          payload.expectedRevision = current.revision;
        }

        const result = await scenarioRequest<T>(command, payload);
        assertOwner();
        intentRequestsRef.current.delete(intent);
        if (result && typeof result === 'object' && 'run' in result) {
          const nextRun = (result as { run?: ScenarioRun }).run;
          if (nextRun && nextRun.id === current.id && nextRun.id === runRef.current?.id && nextRun.revision >= runRef.current.revision) {
            applyRun(nextRun, true);
          }
        }
        return result;
      } catch (err) {
        if (isCurrentOwner() && err instanceof ScenarioApiError && err.code === 'SCENARIO_CONFLICT') {
          const current = runRef.current;
          if (current) {
            try {
              const latest = await scenarioClient.get(current.id);
              if (mountedRef.current && isCurrentOwner() && runRef.current?.id === latest.run.id) {
                applyRun(latest.run, true);
              }
            } catch {
              // Ignore secondary refetch error; primary conflict still surfaces.
            }
          }
          onToastRef.current(
            tRef.current('This workflow changed elsewhere. Showing the latest version.'),
            'error',
            'feedback',
          );
        } else if (err instanceof ScenarioApiError && err.code === 'INVALID_ARGUMENT') {
          intentRequestsRef.current.delete(intent);
        }
        throw err;
      } finally {
        endBusy(intent);
      }
    },
    [applyRun, assertOwner, beginBusy, endBusy, ensureRun, isCurrentOwner],
  );

  const pendingJobs = useMemo(() => countPendingJobs(run), [run]);
  const activeRunId = run?.id ?? null;

  // Poll `sync` every 2500ms while pendingJobs > 0, active, and document is visible.
  useEffect(() => {
    if (!active || !activeRunId || pendingJobs <= 0) return;

    let timer: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;

    const tick = async () => {
      if (cancelled || !isCurrentOwner() || syncInFlightRef.current || document.visibilityState !== 'visible') return;
      syncInFlightRef.current = true;
      try {
        const res = await scenarioClient.sync(activeRunId);
        if (!cancelled && mountedRef.current && isCurrentOwner() && runRef.current?.id === res.run.id) {
          const prev = runRef.current;
          if (
            res.run.revision !== prev.revision ||
            countPendingJobs(res.run) !== countPendingJobs(prev)
          ) {
            applyRun(res.run, true);
          }
        }
      } catch {
        // Keep polling on transient sync error.
      } finally {
        syncInFlightRef.current = false;
      }
    };

    const startPolling = () => {
      if (timer !== null || document.visibilityState !== 'visible') return;
      timer = setInterval(() => {
        void tick();
      }, POLL_INTERVAL_MS);
    };

    const stopPolling = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void tick();
        startPolling();
      } else {
        stopPolling();
      }
    };

    startPolling();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      cancelled = true;
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [active, activeRunId, applyRun, isCurrentOwner, pendingJobs]);

  // Cross-tab refresh on window focus and tab visibility restore.
  useEffect(() => {
    if (!active || !activeRunId) return;
    const onFocus = () => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && countPendingJobs(runRef.current) === 0) {
        void refresh();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [active, activeRunId, refresh]);

  const reload = useCallback(() => {
    setReloadToken(value => value + 1);
  }, []);

  return {
    scenario,
    run,
    loading,
    deferred,
    error,
    pendingJobs,
    sameWorkspace,
    isOtherWorkspace,
    busy,
    ensureRun,
    mutate,
    refresh,
    startNewRun,
    reload,
  };
}
