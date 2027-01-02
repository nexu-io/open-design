import { getPrivateAccountLeaveEpoch, getPrivateSwrIdentity, getPrivateUserLeaveEpoch, isVerifyingPrivateOwner, subscribePrivateSwrIdentity } from '../motion/swrCache';
import { isVerifiedPrivateWorkspace, readPrivateView } from '../motion/privateSession';
import { guardPoolWrite } from './poolUploadScope';
import { isDeferredP2Error } from '../motion/p2Deferred';
import { useCallback, useEffect, useInsertionEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  findScenario,
  scenarioDefinitions,
  type ScenarioDefinition,
  type ScenarioId,
  type ScenarioStepDefinition,
} from '../../../shared/scenarios';
import type {
  PoolRef,
  ScenarioCommand,
  ScenarioRun,
  ScenarioStepState,
} from '../../../shared/scenario-runs';
import { ScenarioApiError, scenarioClient, scenarioRequest } from './scenarioClient';
import { briefChanged, lostResponse, reconcileBrief } from './useBriefAutosave';
import type { BriefSaveRef, ScenarioEdits, ScenarioRunApi } from './stepContract';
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

// These commands create records, versions, jobs or bundles.
const RETAIN_REQUEST = new Set<ScenarioCommand>([
  'create', 'add_pool', 'add_iteration', 'generate', 'create_page', 'embed_image',
  'link_design', 'create_motion', 'link_motion', 'export',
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

type NewRunOptions = { brief?: Record<string, string>; product?: ScenarioEdits['product'] };

export type UseScenarioRunResult = ScenarioRunApi & {
  scenario: ScenarioDefinition;
  run: ScenarioRun | null;
  loading: boolean;
  deferred: boolean;
  error: string | null;
  pendingJobs: number;
  isSelected: () => boolean;
  sameWorkspace: () => boolean;
  isOtherWorkspace: () => boolean;
  startNewRun: (options?: NewRunOptions) => Promise<ScenarioRun>;
  reload: () => void;
};

type RequestScope = {
  scenarioId: ScenarioId;
  runId: string | null;
  run: ScenarioRun | null;
  edits: ScenarioEdits;
  requests: Map<string, { requestId: string; revision: number; command: ScenarioCommand; targets: string[] }>;
  busy: Map<string, number>;
  refreshing?: Promise<void>;
  creating?: Promise<ScenarioRun>;
  starting?: Promise<ScenarioRun>;
  draftRunId?: string;
};

function createDraft(scenario: ScenarioDefinition, runId: string | null): RequestScope {
  const steps = Object.fromEntries(scenario.steps.map(step => [step.id, {}]));
  return {
    scenarioId: scenario.id, runId, run: null, requests: new Map(), busy: new Map(),
    edits: { brief: { values: {}, base: {} }, steps, labels: new Map() },
  };
}

function editorState(draft: RequestScope) {
  return { draft, run: draft.run, busy: new Set(draft.busy.keys()) };
}

function stableArgsSignature(command: ScenarioCommand, args: Record<string, unknown>): string {
  const filtered: Record<string, unknown> = {};
  for (const key of Object.keys(args).sort()) {
    if (key === 'runId' || key === 'requestId') continue;
    filtered[key] = args[key];
  }
  return `${command}:${JSON.stringify(filtered)}`;
}

function poolTarget(ref: PoolRef): string {
  switch (ref.type) {
    case 'asset': return JSON.stringify([ref.type, ref.assetId, ref.versionId]);
    case 'text': return JSON.stringify([ref.type, ref.stepId, ref.iterationId]);
    default: return JSON.stringify([ref.type, ref.projectId]);
  }
}

// Only a successful write to the same target supersedes a lost receipt.
function saveTargets(run: ScenarioRun | null, intent: string, command: ScenarioCommand, args: Record<string, unknown>): string[] {
  if (command === 'add_iteration') return [JSON.stringify([command, intent, args.stepId])];
  if (command === 'add_pool' && Array.isArray(args.items)) return args.items.map(item => poolTarget(item.ref));
  if (command === 'remove_pool') {
    const item = run?.pool.find(item => item.id === args.poolItemId);
    if (item) return [poolTarget(item.ref)];
  }
  return [];
}

async function sendCommand<T>(
  draft: RequestScope,
  intent: string,
  command: ScenarioCommand,
  args: Record<string, unknown>,
  checkOwner: () => void,
): Promise<T> {
  const revision = draft.run?.revision ?? 0;
  const retain = RETAIN_REQUEST.has(command);
  const providedId = retain && typeof args.requestId === 'string' ? args.requestId : undefined;
  // Brief retries reconcile the submitted fields against the latest run.
  const key = providedId || command === 'update_brief' ? null : JSON.stringify([intent, stableArgsSignature(command, args)]);
  const request = (key && draft.requests.get(key)) || {
    requestId: providedId ?? makeScenarioRequestId(command === 'create' ? intent : 'mut'),
    revision,
    command,
    targets: saveTargets(draft.run, intent, command, args),
  };
  if (key) draft.requests.set(key, request);
  const forget = () => {
    if (key && draft.requests.get(key) === request) draft.requests.delete(key);
  };
  try {
    const result = await scenarioRequest<T>(command, {
      ...args, requestId: request.requestId,
      ...(!COMMANDS_WITHOUT_REVISION.has(command) && { expectedRevision: request.revision }),
    });
    // Keep the ID if the owner changed, so a retry after returning finds the accepted write.
    checkOwner();
    if (result == null) throw new TypeError('Incomplete workflow response');
    forget();
    if (request.targets.length) {
      for (const [id, previous] of draft.requests) {
        if (previous.revision <= request.revision && previous.targets.some(target => request.targets.includes(target))) {
          draft.requests.delete(id);
        }
      }
    }
    return result;
  } catch (error) {
    if (error instanceof ScenarioApiError && (error.code === 'SCENARIO_CONFLICT' || error.code === 'INVALID_ARGUMENT')) {
      checkOwner();
      forget();
    }
    if (command === 'update_brief' && intent === 'brief-autosave' && draft.run && lostResponse(error)) {
      reconcileBrief(draft.edits.brief, draft.run.brief, args.brief as ScenarioRun['brief']);
    }
    throw error;
  }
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

  const [loading, setLoading] = useState(Boolean(runId) || resumeLatest);
  const [deferred, setDeferred] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  // Writers capture this editor's target. Navigation only changes which target is displayed.
  const draftFor = useMemo(() => {
    const drafts = new Map<string, RequestScope>();
    return (id: string | null, created?: RequestScope) => {
      if (!id) return createDraft(scenario, null);
      const target = drafts.get(id) ?? created ?? createDraft(scenario, id);
      drafts.set(id, target);
      return target;
    };
  }, [scenario]);
  const [{ draft, run, busy }, setEditor] = useState(() => editorState(draftFor(runId)));
  const requestScope = useRef(draft);
  const selectDraft = useCallback((id: string | null) => {
    const next = draftFor(id);
    requestScope.current = next;
    setEditor(editorState(next));
    return next;
  }, [draftFor]);
  const mountedRef = useRef(true);
  // Both brief editors flush on unmount, including when the workspace is retired.
  const ownerEpoch = useRef(getPrivateAccountLeaveEpoch());
  const userEpoch = useRef(getPrivateUserLeaveEpoch());
  const loadedRef = useRef<string | null>(null);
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

  // Activity hides a live editor during verification. Only an actual unmount retires navigation.
  useInsertionEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyRun = useCallback((target: RequestScope, next: ScenarioRun, detectNewPool = false) => {
    const prev = target.run;
    if (prev && (prev.id !== next.id || prev.revision > next.revision)) return;
    // A fresh read ends setter retries. Exports hash the live revision.
    for (const [key, request] of target.requests) {
      if (!RETAIN_REQUEST.has(request.command) || (request.command === 'export' && request.revision < next.revision)) {
        target.requests.delete(key);
      }
    }
    if (prev?.revision === next.revision && JSON.stringify(prev) === JSON.stringify(next)) return;
    reconcileBrief(target.edits.brief, next.brief);
    target.run = next;
    if (target !== requestScope.current) return;
    if (mountedRef.current && detectNewPool && prev) {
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
    setEditor(editorState(target));
  }, []);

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
  const writer = useSyncExternalStore(subscribePrivateSwrIdentity, getPrivateSwrIdentity);
  const checkAccount = useCallback(() => {
    if (!sameWorkspace()) throw new DOMException('Account changed', 'AbortError');
  }, [sameWorkspace]);

  const changeBusy = useCallback((intent: string, delta: number) => {
    const count = (draft.busy.get(intent) ?? 0) + delta;
    if (count > 0) draft.busy.set(intent, count);
    else draft.busy.delete(intent);
    if (requestScope.current === draft) setEditor(editorState(draft));
  }, [draft]);

  const isSelected = useCallback(() => mountedRef.current && draft === requestScope.current, [draft]);

  // Another draft opened after a workspace switch needs a fresh editor. The old edits stay bound to theirs.
  const workspaceBound = useRef(false);
  const leaveWorkspaceDraft = useCallback((nextRunId: string | null) => {
    const view = readPrivateView();
    if (!workspaceBound.current) {
      // Nothing was editable before the first load, so bind to the workspace that answered it.
      workspaceBound.current = true;
      account.current = view;
      ownerEpoch.current = getPrivateAccountLeaveEpoch();
    }
    const current = requestScope.current;
    if (!sameWorkspace() && (current.run?.id ?? null) !== nextRunId) {
      onWorkspaceRunRef.current?.();
      return true;
    }
    // The original workspace can return while the newly selected run is loading.
    if (current.runId !== nextRunId && current.run?.id !== nextRunId) selectDraft(nextRunId);
    return false;
  }, [sameWorkspace, selectDraft]);

  const startNewRun = useCallback((options?: NewRunOptions): Promise<ScenarioRun> => {
    if (draft.starting) return draft.starting;
    const intent = 'create-new-run';
    changeBusy(intent, 1);
    const assertSelected = () => {
      checkAccount();
      if (!isSelected()) throw new DOMException('The draft changed.', 'AbortError');
    };
    const create = async () => {
      // Only a blank, explicitly requested draft can start outside the retained editor's workspace.
      const fresh = !options?.brief && isOtherWorkspace();
      const epoch = getPrivateAccountLeaveEpoch();
      if (!fresh) {
        assertSelected();
        await briefSaveRef?.current?.();
        assertSelected();
      }
      const args = { ...(options?.brief ? { brief: options.brief } : {}), scenarioId, locale };
      const res = fresh
        ? await scenarioClient.create({ requestId: makeScenarioRequestId('new'), ...args })
        : await sendCommand<{ run: ScenarioRun }>(draft, 'new', 'create', args, checkAccount);
      if (epoch !== getPrivateAccountLeaveEpoch() || !(fresh ? isOtherWorkspace() : sameWorkspace())) {
        throw new DOMException('Account changed', 'AbortError');
      }
      if (!isSelected()) throw new DOMException('The draft changed.', 'AbortError');
      if (fresh) {
        // Route through leaveWorkspaceDraft so the previous form never binds to the new run.
        onRunCreatedRef.current(res.run.id, false);
        return res.run;
      }
      const created = selectDraft(res.run.id);
      created.edits.product = options?.product;
      applyRun(created, res.run);
      setError(null);
      onRunCreatedRef.current(res.run.id, false);
      return res.run;
    };
    const promise = create().finally(() => {
      draft.starting = undefined;
      changeBusy(intent, -1);
    });
    draft.starting = promise;
    return promise;
  }, [applyRun, draft, isSelected, checkAccount, isOtherWorkspace, sameWorkspace, changeBusy, briefSaveRef, locale, scenarioId, selectDraft]);

  const startNewRunRef = useRef(startNewRun);
  startNewRunRef.current = startNewRun;

  // Publishing our own ID and reconnecting Activity continue the same editor.
  useEffect(() => {
    const previous = requestScope.current;
    const sameDraft = previous.scenarioId === scenarioId && (previous.runId === runId || previous.run?.id === runId);
    if (sameDraft) previous.runId = runId;
    // Loading decides whether this needs a fresh editor for the other workspace.
    else if (!isOtherWorkspace()) selectDraft(runId);
    if (!runId && !resumeLatest) {
      if (leaveWorkspaceDraft(null)) return;
      loadedRef.current = null;
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;

    // Returning to a hidden workspace reconnects this effect. Loading again would unmount the editor and its unsaved text.
    const request = JSON.stringify([scenarioId, runId, reloadToken]);
    if (loadedRef.current === request) return;
    loadedRef.current = null;

    // Publishing an ID we just created needs no second read. Re-selecting a saved run does.
    if (sameDraft && runId && previous.run?.id === runId && reloadToken === 0) {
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
          applyRun(requestScope.current, res.run);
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
          applyRun(selectDraft(latest.id), res.run);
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
  }, [applyRun, isOtherWorkspace, leaveWorkspaceDraft, reloadToken, resumeLatest, runId, scenarioId, selectDraft]);

  const ensureRun = useCallback(async (): Promise<ScenarioRun> => {
    checkAccount();
    if (draft.run) return draft.run;
    if (draft.runId) throw new DOMException('The draft has not loaded.', 'AbortError');
    if (draft.creating) return draft.creating;
    changeBusy('ensure-run', 1);
    draft.creating = sendCommand<{ run: ScenarioRun }>(draft, 'create', 'create', { scenarioId, locale }, checkAccount)
      .then(({ run }) => {
        checkAccount();
        draftFor(run.id, draft);
        applyRun(draft, run);
        draft.draftRunId = run.id;
        if (isSelected()) {
          onRunCreatedRef.current(run.id, true);
        }
        return run;
      })
      .finally(() => {
        draft.creating = undefined;
        changeBusy('ensure-run', -1);
      });
    return draft.creating;
  }, [applyRun, draft, isSelected, checkAccount, changeBusy, draftFor, locale, scenarioId]);

  const refresh = useCallback((options?: { throwOnError?: boolean }): Promise<void> => {
    const current = draft.run;
    if (!current || !sameWorkspace()) return Promise.resolve();
    draft.refreshing ??= (countPendingJobs(current) ? scenarioClient.sync(current.id) : scenarioClient.get(current.id))
      .then(res => applyRun(draft, res.run, true))
      .finally(() => { draft.refreshing = undefined; });
    // Passive refresh stays quiet; task reconciliation surfaces failed reads.
    return options?.throwOnError ? draft.refreshing : draft.refreshing.catch(() => {});
  }, [applyRun, draft, sameWorkspace]);

  const mutate = useCallback(
    async <T = { run: ScenarioRun }>(
      intent: string,
      command: ScenarioCommand,
      args: Record<string, unknown> = {},
    ): Promise<T> => {
      const checkPool = command === 'add_pool' ? guardPoolWrite(mountedRef) : undefined;
      const checkWrite = () => {
        checkAccount();
        if (checkPool) checkPool();
        // Guest sign-in keeps the editor, but a write queued before it must not run as the new account.
        else if (!writer && getPrivateSwrIdentity()) throw new DOMException('Account changed', 'AbortError');
      };
      changeBusy(intent, 1);
      try {
        checkWrite();
        const current = await ensureRun();
        const patch = command === 'update_brief' ? args.brief as ScenarioRun['brief'] : undefined;
        const send = () => {
          checkWrite();
          const latest = draft.run ?? current;
          if (patch && briefChanged(draft.edits.brief, current.brief, latest.brief, patch)) {
            throw new ScenarioApiError('SCENARIO_CONFLICT', 'Brief changed elsewhere');
          }
          return sendCommand<T>(draft, intent, command, { ...args, runId: latest.id }, checkWrite);
        };
        const result = await send().catch(async error => {
          if (!(error instanceof ScenarioApiError && error.code === 'SCENARIO_CONFLICT')) throw error;
          checkWrite();
          const latest = await scenarioClient.get(current.id).catch(() => null);
          if (latest) applyRun(draft, latest.run, true);
          if (!latest || !patch) throw error;
          return send();
        });
        if (result && typeof result === 'object' && 'run' in result) {
          const next = (result as { run?: ScenarioRun }).run;
          if (next) applyRun(draft, next, true);
        }
        return result;
      } catch (err) {
        checkWrite();
        if (err instanceof ScenarioApiError && err.code === 'SCENARIO_CONFLICT' && isSelected()) {
          onToastRef.current(
            tRef.current('This workflow changed elsewhere. Showing the latest version.'),
            'error',
            'feedback',
          );
        }
        throw err;
      } finally {
        changeBusy(intent, -1);
      }
    },
    [applyRun, checkAccount, changeBusy, draft, ensureRun, isSelected, writer],
  );

  const pendingJobs = useMemo(() => countPendingJobs(run), [run]);
  const activeRunId = run?.id ?? null;

  // Poll `sync` every 2500ms while pendingJobs > 0, active, and document is visible.
  useEffect(() => {
    if (!active || !activeRunId || pendingJobs <= 0) return;

    let timer: ReturnType<typeof setInterval> | null = null;
    const tick = () => {
      if (document.visibilityState === 'visible') void refresh();
    };

    const startPolling = () => {
      if (timer !== null || document.visibilityState !== 'visible') return;
      timer = setInterval(tick, POLL_INTERVAL_MS);
    };

    const stopPolling = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        tick();
        startPolling();
      } else {
        stopPolling();
      }
    };

    startPolling();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [active, activeRunId, refresh, pendingJobs]);

  // Cross-tab refresh on window focus and tab visibility restore.
  useEffect(() => {
    if (!active || !activeRunId) return;
    const onFocus = () => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && countPendingJobs(requestScope.current.run) === 0) {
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
    edits: draft.edits,
    draftRunId: draft.draftRunId,
    isSelected,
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
