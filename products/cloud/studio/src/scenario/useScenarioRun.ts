import { getPrivateAccountLeaveEpoch, getPrivateUserLeaveEpoch, isVerifyingPrivateOwner } from '../motion/swrCache';
import { isVerifiedPrivateWorkspace, readPrivateView } from '../motion/privateSession';
import { guardPoolWrite } from './poolUploadScope';
import { isDeferredP2Error } from '../motion/p2Deferred';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

type RequestScope = {
  scenarioId: ScenarioId;
  runId: string | null;
  createRequestId?: string;
  draftRunId?: string;
};

function stableArgsSignature(command: ScenarioCommand, args: Record<string, unknown>): string {
  const filtered: Record<string, unknown> = {};
  for (const key of Object.keys(args).sort()) {
    if (key === 'runId' || key === 'requestId') continue;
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
  // Both brief editors flush on unmount, including when the workspace is retired.
  const ownerEpoch = useRef(getPrivateAccountLeaveEpoch());
  const userEpoch = useRef(getPrivateUserLeaveEpoch());
  const loadedRef = useRef<string | null>(null);
  const ensurePromiseRef = useRef<Promise<ScenarioRun> | null>(null);
  const newRunPromiseRef = useRef<Promise<ScenarioRun> | null>(null);
  const intentRequestsRef = useRef<Map<string, { requestId: string; signature: string; revision: number }>>(new Map());
  const busyCountsRef = useRef<Map<string, number>>(new Map());
  const syncInFlightRef = useRef(false);
  const refreshPromiseRef = useRef<Promise<void> | null>(null);

  const onRunCreatedRef = useRef(onRunCreated);
  onRunCreatedRef.current = onRunCreated;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;
  const onNewPoolItemsRef = useRef(onNewPoolItems);
  onNewPoolItemsRef.current = onNewPoolItems;
  const onWorkspaceRunRef = useRef(onWorkspaceRun);
  onWorkspaceRunRef.current = onWorkspaceRun;
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyRun = useCallback((next: ScenarioRun | null, detectNewPool = false) => {
    const prev = runRef.current;
    if (mountedRef.current && detectNewPool && prev && next && prev.id === next.id) {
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
    // Activity retains state updates while hidden. React discards them on unmount.
    setRunState(next);
  }, []);

  const beginBusy = useCallback((intent: string) => {
    const nextCount = (busyCountsRef.current.get(intent) ?? 0) + 1;
    busyCountsRef.current.set(intent, nextCount);
    setBusy(new Set(busyCountsRef.current.keys()));
  }, []);

  const endBusy = useCallback((intent: string) => {
    const currentCount = busyCountsRef.current.get(intent) ?? 0;
    if (currentCount <= 1) {
      busyCountsRef.current.delete(intent);
    } else {
      busyCountsRef.current.set(intent, currentCount - 1);
    }
    setBusy(new Set(busyCountsRef.current.keys()));
  }, []);

  // Reconnecting Activity and publishing our own run ID both continue the current draft.
  const requestScope = useRef<RequestScope>({ scenarioId, runId });
  useEffect(() => {
    const previous = requestScope.current;
    if (previous.scenarioId === scenarioId && (previous.runId === runId || runId === runRef.current?.id)) {
      previous.runId = runId;
      return;
    }
    requestScope.current = { scenarioId, runId };
    if (previous.scenarioId !== scenarioId) {
      intentRequestsRef.current.clear();
    } else if (!previous.runId && runId) {
      // The outgoing blank editor can still flush while the selected run loads.
      requestScope.current.createRequestId = previous.createRequestId;
    }
    ensurePromiseRef.current = null;
    newRunPromiseRef.current = null;
  }, [scenarioId, runId]);

  // Hydrate a cold editor once. A sibling workspace keeps the form visible but cannot save it.
  const account = useRef(readPrivateView());
  if (account.current.owner === undefined && ownerEpoch.current === getPrivateAccountLeaveEpoch()) account.current = readPrivateView();
  const sameWorkspace = useCallback(() => {
    const { revision, owner, masked } = readPrivateView();
    if (masked || isVerifyingPrivateOwner() || account.current.revision !== revision || userEpoch.current !== getPrivateUserLeaveEpoch()) return false;
    if (account.current.owner && account.current.owner !== owner) return false;
    // A verified return to this draft's owner permits fresh edits. A storage marker alone cannot.
    return ownerEpoch.current === getPrivateAccountLeaveEpoch() || (!!account.current.owner && isVerifiedPrivateWorkspace());
  }, []);
  const isOtherWorkspace = useCallback(() => {
    const { revision, owner } = readPrivateView();
    return !isVerifyingPrivateOwner() && !!account.current.owner && account.current.owner !== owner && account.current.revision === revision
      && userEpoch.current === getPrivateUserLeaveEpoch() && isVerifiedPrivateWorkspace();
  }, []);
  const checkAccount = useCallback(() => {
    if (!sameWorkspace()) throw new DOMException('Account changed', 'AbortError');
  }, [sameWorkspace]);

  const assertDraft = useCallback((draft: RequestScope) => {
    checkAccount();
    if (draft !== requestScope.current) throw new DOMException('The draft changed.', 'AbortError');
  }, [checkAccount]);

  // Another draft opened after a workspace switch needs a fresh editor. The old edits stay bound to theirs.
  const workspaceBound = useRef(false);
  const leaveWorkspaceDraft = useCallback((nextRunId: string | null) => {
    const view = readPrivateView();
    if (!workspaceBound.current) {
      // Nothing was editable before the first load, so bind to the workspace that answered it.
      workspaceBound.current = true;
      account.current = view;
      ownerEpoch.current = getPrivateAccountLeaveEpoch();
      return false;
    }
    if (sameWorkspace() || (runRef.current?.id ?? null) === nextRunId) return false;
    onWorkspaceRunRef.current?.();
    return true;
  }, [sameWorkspace]);

  const startNewRun = useCallback((options?: { brief?: Record<string, string> }): Promise<ScenarioRun> => {
    if (newRunPromiseRef.current) return newRunPromiseRef.current;
    const intent = 'create-new-run';
    beginBusy(intent);
    const create = async () => {
      // Only a blank, explicitly requested draft can start outside the retained editor's workspace.
      const fresh = !options?.brief && isOtherWorkspace();
      const epoch = getPrivateAccountLeaveEpoch();
      const draft = requestScope.current;
      if (!fresh) {
        checkAccount();
        await briefSaveRef?.current?.();
        assertDraft(draft);
      }
      const res = await scenarioClient.create({
        requestId: makeScenarioRequestId('new'),
        ...(options?.brief ? { brief: options.brief } : {}),
        scenarioId,
        locale,
      });
      if (epoch !== getPrivateAccountLeaveEpoch() || !(fresh ? isOtherWorkspace() : sameWorkspace())) {
        throw new DOMException('Account changed', 'AbortError');
      }
      if (draft !== requestScope.current) throw new DOMException('The draft changed.', 'AbortError');
      if (fresh) {
        // Route through leaveWorkspaceDraft so the previous form never binds to the new run.
        onRunCreatedRef.current(res.run.id, false);
        return res.run;
      }
      requestScope.current = { scenarioId, runId: res.run.id };
      ensurePromiseRef.current = null;
      applyRun(res.run, false);
      setError(null);
      onRunCreatedRef.current(res.run.id, false);
      return res.run;
    };
    const promise = create().finally(() => {
      if (newRunPromiseRef.current === promise) newRunPromiseRef.current = null;
      endBusy(intent);
    });
    newRunPromiseRef.current = promise;
    return promise;
  }, [applyRun, assertDraft, beginBusy, endBusy, briefSaveRef, checkAccount, isOtherWorkspace, sameWorkspace, locale, scenarioId]);

  const startNewRunRef = useRef(startNewRun);
  startNewRunRef.current = startNewRun;

  // Initial load & runId changes.
  useEffect(() => {
    if (!runId && !resumeLatest) {
      if (leaveWorkspaceDraft(null)) return;
      loadedRef.current = null;
      applyRun(null, false);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;

    // Returning to a hidden workspace reconnects this effect. Loading again would unmount the editor and its unsaved text.
    const request = JSON.stringify([scenarioId, runId, reloadToken]);
    if (loadedRef.current === request) return;
    loadedRef.current = null;

    // Skip redundant fetch if the requested runId is already loaded for this scenario.
    if (runId && runRef.current && runRef.current.id === runId && runRef.current.scenarioId === scenarioId && reloadToken === 0) {
      loadedRef.current = request;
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
          applyRun(res.run, false);
          setLoading(false);
          loadedRef.current = request;
          return;
        }

        // No runId: check latest non-archived run within 14 days.
        const listed = await scenarioClient.list({ scenarioId, limit: 1 });
        if (cancelled) return;
        const latest = listed.runs[0];
        if (latest && latest.archivedAt === null && Date.now() - latest.updatedAt <= FOURTEEN_DAYS_MS) {
          const res = await scenarioClient.get(latest.id);
          if (cancelled || leaveWorkspaceDraft(null)) return;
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

        // Draft mode: run stays null until first mutation.
        if (leaveWorkspaceDraft(null)) return;
        applyRun(null, false);
        setLoading(false);
        loadedRef.current = request;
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

  const ensureRun = useCallback(async (checkWrite = checkAccount): Promise<ScenarioRun> => {
    checkWrite();
    if (runRef.current && runRef.current.scenarioId === scenarioId) {
      return runRef.current;
    }
    const draft = requestScope.current;
    if (ensurePromiseRef.current) {
      const created = await ensurePromiseRef.current;
      assertDraft(draft);
      return created;
    }
    draft.createRequestId ??= makeScenarioRequestId('create');
    beginBusy('ensure-run');
    try {
      // A brief save can share creation with an upload that gets cancelled on navigation.
      const creation = scenarioClient.create({
        requestId: draft.createRequestId,
        scenarioId,
        locale,
      }).then(result => result.run);
      ensurePromiseRef.current = creation;
      const created = await creation;
      checkWrite();
      assertDraft(draft);
      if (!draft.runId) {
        draft.draftRunId = created.id;
        applyRun(created, false);
        onRunCreatedRef.current(created.id, true);
      }
      return created;
    } finally {
      if (draft === requestScope.current) ensurePromiseRef.current = null;
      endBusy('ensure-run');
    }
  }, [applyRun, assertDraft, beginBusy, endBusy, locale, scenarioId, checkAccount]);

  const refresh = useCallback((options?: { throwOnError?: boolean }): Promise<void> => {
    if (refreshPromiseRef.current) {
      // fail-open: Passive refresh suppresses background read errors.
      return options?.throwOnError ? refreshPromiseRef.current : refreshPromiseRef.current.catch(() => {});
    }
    const current = runRef.current;
    if (!current || !sameWorkspace()) return Promise.resolve();
    const promise = (async () => {
      try {
        const hasPending = countPendingJobs(current) > 0;
        const res = hasPending ? await scenarioClient.sync(current.id) : await scenarioClient.get(current.id);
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
  }, [applyRun, sameWorkspace]);

  const mutate = useCallback(
    async <T = { run: ScenarioRun }>(
      intent: string,
      command: ScenarioCommand,
      args: Record<string, unknown> = {},
    ): Promise<T> => {
      const checkPool = command === 'add_pool' ? guardPoolWrite(mountedRef) : undefined;
      const checkWrite = () => { checkAccount(); checkPool?.(); };
      beginBusy(intent);
      let key = '';
      let requestId = typeof args.requestId === 'string' ? args.requestId : '';
      const forgetRequest = () => {
        if (intentRequestsRef.current.get(key)?.requestId === requestId) intentRequestsRef.current.delete(key);
      };
      try {
        const current = await ensureRun(checkWrite);
        checkWrite();
        key = JSON.stringify([current.id, intent]);
        let revision = current.revision;
        if (!requestId) {
          const signature = stableArgsSignature(command, command === 'update_brief'
            ? { ...args, expectedRevision: args.expectedRevision ?? revision }
            : args);
          const existing = intentRequestsRef.current.get(key);
          if (existing && existing.signature === signature) {
            requestId = existing.requestId;
            // A generation receipt includes the revision sent before the job was accepted.
            if (command === 'generate') revision = existing.revision;
          } else {
            requestId = makeScenarioRequestId('mut');
            intentRequestsRef.current.set(key, { requestId, signature, revision });
          }
        }

        const payload: Record<string, unknown> = {
          ...args,
          runId: current.id,
          requestId,
        };
        if (!COMMANDS_WITHOUT_REVISION.has(command) && payload.expectedRevision === undefined) {
          payload.expectedRevision = revision;
        }

        const result = await scenarioRequest<T>(command, payload);
        checkWrite();
        forgetRequest();
        if (result && typeof result === 'object' && 'run' in result) {
          const nextRun = (result as { run?: ScenarioRun }).run;
          if (nextRun && nextRun.id === current.id && nextRun.id === runRef.current?.id && nextRun.revision >= runRef.current.revision) {
            applyRun(nextRun, true);
          }
        }
        return result;
      } catch (err) {
        checkWrite();
        if (err instanceof ScenarioApiError && err.code === 'SCENARIO_CONFLICT') {
          if (command === 'generate') forgetRequest();
          const current = runRef.current;
          if (current) {
            try {
              const latest = await scenarioClient.get(current.id);
              if (mountedRef.current && runRef.current?.id === latest.run.id) {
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
          forgetRequest();
        }
        throw err;
      } finally {
        endBusy(intent);
      }
    },
    [applyRun, beginBusy, endBusy, ensureRun, checkAccount],
  );

  const pendingJobs = useMemo(() => countPendingJobs(run), [run]);
  const activeRunId = run?.id ?? null;

  // Poll `sync` every 2500ms while pendingJobs > 0, active, and document is visible.
  useEffect(() => {
    if (!active || !activeRunId || pendingJobs <= 0) return;

    let timer: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;

    const tick = async () => {
      if (cancelled || syncInFlightRef.current || document.visibilityState !== 'visible' || !sameWorkspace()) return;
      syncInFlightRef.current = true;
      try {
        const res = await scenarioClient.sync(activeRunId);
        if (!cancelled && mountedRef.current && runRef.current?.id === res.run.id) {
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
  }, [active, activeRunId, applyRun, pendingJobs, sameWorkspace]);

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
    draftRunId: requestScope.current.draftRunId,
    busy,
    ensureRun,
    mutate,
    refresh,
    startNewRun,
    sameWorkspace,
    isOtherWorkspace,
    reload,
  };
}
