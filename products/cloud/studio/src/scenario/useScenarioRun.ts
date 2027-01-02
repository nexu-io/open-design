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
import type { IterationOutput, ScenarioCommand, ScenarioRun, ScenarioStepState } from '../../../shared/scenario-runs';
import { ScenarioApiError, scenarioClient, scenarioRequest } from './scenarioClient';
import { briefChanges, lostResponse, sameValue } from './useBriefAutosave';
import type { BriefEdit, BriefSaveRef, ScenarioEdits, ScenarioRunApi } from './stepContract';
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

type PendingRequest = {
  requestId: string;
  revision?: number;
  pageTitle?: string;
  command: ScenarioCommand;
  stepIds: string[];
  pending?: Promise<unknown>;
};

type RequestScope = {
  scenarioId: ScenarioId;
  runId: string | null;
  run: ScenarioRun | null;
  edits: ScenarioEdits;
  requests: Map<string, PendingRequest>;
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

function superseded(request: PendingRequest, previous: ScenarioRun | null, next: ScenarioRun) {
  // A later version can replace a save, but cannot undo a paid job.
  if (request.command === 'generate') return false;
  if (request.revision === undefined) return false;
  if (!RETAIN_REQUEST.has(request.command)) return true;
  if (request.command === 'export') return request.revision < next.revision;
  // Compare each snapshot so even a temporary promotion retires a saved version.
  return request.stepIds.some(id => {
    const before = previous?.steps[id];
    const after = next.steps[id];
    if (!before || !after) return false;
    const count = before.iterations.length;
    if (before.iterations.some((item, index) => item.id !== after.iterations[index]?.id)) return true;
    if (after.iterations.length === count) return before.activeIterationId !== after.activeIterationId;
    const added = after.iterations[count];
    return after.iterations.length !== count + 1 || added.requestId !== request.requestId || after.activeIterationId !== added.id;
  });
}

function confirmedGeneration(run: ScenarioRun | null | undefined, request: PendingRequest) {
  const iteration = run?.steps[request.stepIds[0]]?.iterations.find(item => item.requestId === request.requestId);
  if (iteration?.job) return { run, iteration, job: { ...iteration.job, id: iteration.job.jobId } };
}

async function confirmedBriefValues(
  unanswered: NonNullable<BriefEdit['unanswered']>,
  patch: ScenarioRun['brief'],
  latest: ScenarioRun,
) {
  const { requestId, revision, values, base } = unanswered;
  if (latest.revision <= revision) return;
  const disputed = Object.keys(values).filter(id =>
    id in patch && !sameValue(latest.brief[id], values[id]) && !sameValue(latest.brief[id], patch[id]));
  if (!requestId || !disputed.length || disputed.some(id => !sameValue(latest.brief[id], base[id]))) return values;
  // One revision cannot both commit and revert a field. For a longer gap the
  // stale revision makes replay a receipt check that cannot change the run.
  if (latest.revision === revision + 1) return;
  try {
    await scenarioRequest('update_brief', { runId: latest.id, requestId, expectedRevision: revision, brief: values });
    return values;
  } catch (error) {
    if (!(error instanceof ScenarioApiError && error.code === 'SCENARIO_CONFLICT')) throw error;
  }
}

async function sendCommand<T>(
  draft: RequestScope,
  intent: string,
  command: ScenarioCommand,
  args: Record<string, unknown>,
  checkOwner: () => void,
  readCurrent?: () => Promise<void>,
): Promise<T> {
  const edit = draft.edits.brief;
  const versionBase = edit.versionBase;
  const iteration = command === 'add_iteration' ? args.iteration as { outputs?: IterationOutput[] } : undefined;
  const brief = iteration?.outputs?.find(output => output.type === 'brief');
  if (brief && iteration && draft.run) {
    const lost = edit.retry && 'requestId' in edit.retry ? edit.retry : undefined;
    if (lost) await readCurrent?.();
    const run = draft.run;
    const step = run.steps[String(args.stepId)];
    const saved = lost && step.iterations.find(item => item.requestId === lost.requestId);
    if (saved) {
      if (edit.retry === lost) {
        edit.retry = undefined;
        edit.versionBase = undefined;
      }
      return { run, iteration: saved } as T;
    }
    // Autosave had confirmed these fields before the version was sent. Any later change is another editor's.
    if (lost && (step.activeIterationId !== lost.activeIterationId || Object.entries(lost.values).some(([id, value]) =>
      !sameValue(run.brief[id], lost.base[id]) && !sameValue(run.brief[id], value)))) {
      // The local text stays visible. Another click then saves it over what this conflict reported.
      edit.retry = { ...lost, base: run.brief, activeIterationId: step.activeIterationId };
      throw new ScenarioApiError('SCENARIO_CONFLICT', 'Brief changed elsewhere');
    }
    // A retry owns only edited fields. A fresh snapshot also includes form defaults.
    const values = lost
      ? { ...run.brief, ...lost.values }
      : { ...brief.values, ...run.brief };
    const outputs = iteration.outputs?.map(output => output === brief ? { ...brief, values } : output);
    args = { ...args, iteration: { ...iteration, outputs } };
  }
  const confirmed = draft.run;
  const revision = confirmed?.revision ?? 0;
  const retain = RETAIN_REQUEST.has(command);
  const providedId = retain && typeof args.requestId === 'string' ? args.requestId : undefined;
  // Brief retries reconcile the submitted fields against the latest run.
  const key = providedId || command === 'update_brief' ? null : JSON.stringify([intent, stableArgsSignature(command, args)]);
  const retry = key ? draft.requests.get(key) : undefined;
  // Reopening a step can submit the same save before its first response arrives.
  if (retry?.pending) return retry.pending as Promise<T>;
  const request: PendingRequest = retry ?? {
    requestId: providedId ?? makeScenarioRequestId(command === 'create' ? intent : 'mut'),
    command,
    stepIds: typeof args.stepId === 'string' ? [args.stepId]
      : args.recordIteration && Array.isArray(args.items) ? args.items.flatMap(item => item.stepId ?? item.ref?.stepId ?? []) : [],
  };
  request.revision ??= revision;
  if (command === 'create_page' && !args.title && draft.run) {
    // Design checks the original title on replay, even if the workflow was renamed.
    const step = findScenario(draft.scenarioId)?.steps.find(item => item.id === args.stepId);
    if (step) request.pageTitle ??= `${draft.run.title} · ${step.title}`.slice(0, 120);
    args = { ...args, title: request.pageTitle };
  }
  if (key) draft.requests.set(key, request);
  const forget = () => {
    checkOwner();
    if (key && draft.requests.get(key) === request) draft.requests.delete(key);
  };
  async function submit(): Promise<T> {
    if (retry && command === 'generate') {
      const confirmed = confirmedGeneration(draft.run, request);
      if (confirmed) return confirmed as T;
    }
    const result = await scenarioRequest<T>(command, {
      ...args, requestId: request.requestId,
      ...(!COMMANDS_WITHOUT_REVISION.has(command) && { expectedRevision: request.revision }),
    }).catch(error => {
      // A failed follow-up read says nothing about whether the write was accepted.
      if (error instanceof ScenarioApiError) {
        // The project may already exist when linking fails the revision check.
        if (command === 'create_page' && error.code === 'SCENARIO_CONFLICT') {
          request.revision = undefined;
          throw error;
        }
        const rejected = error.code === 'SCENARIO_CONFLICT' || error.code === 'INVALID_ARGUMENT';
        if (error.applied === false || (error.applied === undefined && (error.status ?? 0) < 500 && rejected)) forget();
      }
      throw error;
    });
    // Keep the ID if the owner changed, so a retry after returning finds the accepted write.
    checkOwner();
    if (result == null) throw new TypeError('Incomplete workflow response');
    // A receipt contains the run at commit time. Check the live run before
    // acknowledging a replay, even if no focus refresh followed a remote edit.
    const receipt = result as { run?: ScenarioRun; iteration?: { id: string }; poolItemIds?: string[] };
    if (command === 'generate') {
      if (retry && readCurrent) {
        await readCurrent();
        checkOwner();
      }
      const confirmed = confirmedGeneration(draft.run, request)
        ?? (receipt.run?.id === draft.run?.id && confirmedGeneration(receipt.run, request));
      if (!confirmed) throw new TypeError('Incomplete workflow response');
      return confirmed as T;
    }
    if (retry && key && readCurrent && (receipt.iteration || receipt.poolItemIds)) {
      await readCurrent();
      checkOwner();
      const removed = receipt.poolItemIds?.some(id => !draft.run?.pool.some(item => item.id === id));
      if (removed || draft.requests.get(key) !== request) {
        forget();
        return sendCommand<T>(draft, intent, command, args, checkOwner, readCurrent);
      }
      return { ...result, run: draft.run };
    }
    // A newer snapshot can overtake even the first response.
    if (receipt.iteration && draft.run && receipt.run && draft.run.revision > receipt.run.revision
      && draft.run.steps[request.stepIds[0]]?.activeIterationId !== receipt.iteration.id) {
      forget();
      throw new ScenarioApiError('SCENARIO_CONFLICT', 'Active version changed elsewhere');
    }
    return result;
  }

  try {
    const pending = submit();
    request.pending = pending;
    const result = await pending;
    // Only a write sent against the click revision can advance a waiting Restore.
    if (intent === 'brief-autosave' && edit.restore?.revision === revision) edit.restore.revision++;
    if (brief && edit.versionBase === versionBase) {
      edit.retry = undefined;
      edit.versionBase = undefined;
    }
    forget();
    return result;
  } catch (error) {
    checkOwner();
    if (brief && lostResponse(error)) {
      forget();
      if (edit.versionBase === versionBase) {
        // Only fields edited here belong to the retry, even though a version stores the full form.
        const values = briefChanges({ ...brief.values, ...versionBase }, brief.values);
        edit.retry = {
          requestId: request.requestId, values, base: confirmed?.brief ?? {},
          activeIterationId: confirmed?.steps[String(args.stepId)].activeIterationId,
        };
      }
    }
    if (command === 'update_brief' && args.brief && lostResponse(error)) {
      const values = args.brief as ScenarioRun['brief'];
      edit.unanswered = { requestId: request.requestId, revision, base: confirmed?.brief ?? {}, values };
      if (intent === 'brief-restore' && edit.restore && edit.versionBase === versionBase) {
        edit.retry = { restoreId: edit.restore.id, values };
      }
    }
    throw error;
  } finally {
    request.pending = undefined;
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
    for (const [key, request] of target.requests) {
      if (superseded(request, prev, next)) target.requests.delete(key);
    }
    if (prev?.revision === next.revision && JSON.stringify(prev) === JSON.stringify(next)) return;
    // Once observed, a write needs no receipt check, even if a later refresh reverts it.
    const unanswered = target.edits.brief.unanswered;
    if (unanswered && next.revision > unanswered.revision
      && Object.entries(unanswered.values).every(([id, value]) => sameValue(next.brief[id], value))) {
      unanswered.requestId = undefined;
    }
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
      .then(res => {
        checkAccount();
        applyRun(draft, res.run, true);
      })
      .finally(() => { draft.refreshing = undefined; });
    // Passive refresh stays quiet; task reconciliation surfaces failed reads.
    return options?.throwOnError ? draft.refreshing : draft.refreshing.catch(() => {});
  }, [applyRun, checkAccount, draft, sameWorkspace]);

  const mutate = useCallback(
    async <T = { run: ScenarioRun }>(
      intent: string,
      command: ScenarioCommand,
      args: Record<string, unknown> = {},
    ): Promise<T> => {
      const edit = draft.edits.brief;
      const restore = intent === 'brief-restore' && edit.restore;
      const versionBase = edit.versionBase;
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
        // The blur save reports its own errors and must finish before Restore reads its base.
        if (restore && edit.pending) await edit.pending;
        const current = await ensureRun();
        const readCurrent = async () => {
          checkWrite();
          const fresh = await scenarioClient.get(current.id);
          checkWrite();
          applyRun(draft, fresh.run, true);
        };
        const patch = command === 'update_brief' ? args.brief as ScenarioRun['brief'] : undefined;
        const unanswered = edit.unanswered;
        if (patch && unanswered) {
          // A no-op has no revision check at the gateway, so confirm it with a fresh read.
          const guarded = intent === 'brief-autosave' && Object.keys(briefChanges(current.brief, patch)).length > 0;
          if (!guarded || current.revision === unanswered.revision) {
            await readCurrent().catch(error => {
              if (!guarded || !(error instanceof ScenarioApiError) || !lostResponse(error)) throw error;
            });
          }
        }
        const send = async () => {
          checkWrite();
          const latest = draft.run ?? current;
          let payload = args;
          if (patch) {
            if (restore && latest.revision !== restore.revision) {
              const ownSave = unanswered && !unanswered.requestId && unanswered.revision === restore.revision
                && latest.revision === restore.revision + 1;
              if (!ownSave) throw new ScenarioApiError('SCENARIO_CONFLICT', 'Brief changed elsewhere');
            }
            // A blank draft only learns its starting values when creation finishes.
            for (const id of Object.keys(edit.values)) {
              if (!(id in edit.base)) edit.base[id] = current.brief[id];
            }
            const base = restore ? current.brief : { ...current.brief, ...edit.base };
            const prior = unanswered && await confirmedBriefValues(unanswered, patch, latest);
            checkWrite();
            if (draft.run !== latest) throw new ScenarioApiError('SCENARIO_CONFLICT', 'Brief changed elsewhere');
            // The blur save may already have drained input queued after the click.
            if (restore && edit.versionBase !== versionBase) return { run: latest } as T;
            const changes = briefChanges(base, patch, latest.brief, prior);
            const explicit = args.expectedRevision === latest.revision;
            if (!explicit && !Object.keys(changes).length) return { run: latest } as T;
            payload = { ...args, brief: explicit ? patch : changes };
          }
          return sendCommand<T>(draft, intent, command, { ...payload, runId: latest.id }, checkWrite, readCurrent);
        };
        const result = await send().catch(async error => {
          if (!(error instanceof ScenarioApiError && error.code === 'SCENARIO_CONFLICT')) throw error;
          checkWrite();
          await readCurrent().catch(() => {
            checkWrite();
            throw error;
          });
          if (!patch || restore) throw error;
          return send();
        });
        checkWrite();
        if (result && typeof result === 'object' && 'run' in result) {
          const next = (result as { run?: ScenarioRun }).run;
          if (next) {
            if (restore) {
              // Input accepted during the request starts from our restored values.
              for (const id of Object.keys(edit.values)) edit.base[id] = next.brief[id];
              edit.unanswered = undefined;
              if (draft.run && draft.run.revision > next.revision) {
                throw new ScenarioApiError('SCENARIO_CONFLICT', 'Brief changed elsewhere');
              }
            }
            applyRun(draft, next, true);
          }
        }
        return result;
      } catch (err) {
        checkWrite();
        if (err !== edit.conflict && err instanceof ScenarioApiError && err.code === 'SCENARIO_CONFLICT' && isSelected()) {
          // Only a conflict shown to this editor can be overridden by its next click.
          if (intent === 'brief-autosave') edit.conflict = err;
          if (restore) edit.unanswered = undefined;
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
