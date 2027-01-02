// @vitest-environment happy-dom
import { Activity, act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import type { ScenarioRun, ScenarioRunSummary, StepIteration } from '../../../shared/scenario-runs';
import { findScenario } from '../../../shared/scenarios';
import * as session from '../motion/privateSession';
import { getPrivateAccountLeaveEpoch, setPrivateSwrIdentity } from '../motion/swrCache';
import {
  useScenarioRun,
  type UseScenarioRunOptions,
  type UseScenarioRunResult,
} from './useScenarioRun';

const RUN_ID_1 = '11111111-1111-4111-8111-111111111111';
const RUN_ID_2 = '22222222-2222-4222-8222-222222222222';
const ITER_ID_1 = '33333333-3333-4333-8333-333333333333';

function makeRun(overrides: Partial<ScenarioRun> = {}): ScenarioRun {
  const scenario = findScenario('black-friday')!;
  const steps: ScenarioRun['steps'] = {};
  for (const step of scenario.steps) {
    steps[step.id] = {
      stepId: step.id,
      status: step.type === 'brief' ? 'in-progress' : 'todo',
      iterations: [],
      activeIterationId: null,
      bindings: {},
      draft: {},
      links: {},
    };
  }
  const now = Date.now();
  return {
    schemaVersion: 1,
    id: RUN_ID_1,
    scenarioId: 'black-friday',
    title: 'Black Friday e-commerce · 2026-11-20',
    locale: 'en',
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    revision: 1,
    brief: {},
    activeStepId: 'brief',
    steps,
    pool: [],
    ...overrides,
  };
}

function makeSummary(run: ScenarioRun, pendingJobs = 0): ScenarioRunSummary {
  return {
    id: run.id,
    scenarioId: run.scenarioId,
    title: run.title,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    archivedAt: run.archivedAt,
    revision: run.revision,
    activeStepId: run.activeStepId,
    poolCount: run.pool.length,
    doneSteps: 0,
    pendingJobs,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function generationResponse(run: ScenarioRun, args: Record<string, unknown>) {
  const iteration: StepIteration = {
    id: ITER_ID_1, number: 1, createdAt: 0, source: 'generated', inputs: [], outputs: [],
    requestId: String(args.requestId),
    job: { jobId: 'job-1', state: 'queued', modality: 'image', model: 'fixture' },
  };
  const snapshot = structuredClone(run);
  snapshot.steps[String(args.stepId)].iterations.push(iteration);
  return jsonResponse({ run: snapshot, iteration, job: { ...iteration.job, id: iteration.job!.jobId } });
}

function parsePhase1Call(init?: RequestInit): { command: string; args: Record<string, unknown> } {
  const body = JSON.parse(String(init?.body ?? '{}'));
  const scenario = body.arguments?.scenario ?? {};
  const { command, ...args } = scenario;
  return { command, args };
}

let container: HTMLDivElement;
let root: Root;

function renderHook(
  props: UseScenarioRunOptions,
  onValue: (value: UseScenarioRunResult) => void,
) {
  function Harness(options: UseScenarioRunOptions) {
    const state = useScenarioRun(options);
    useEffect(() => {
      onValue(state);
    });
    return null;
  }
  act(() => {
    root.render(<Harness {...props} />);
  });
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('useScenarioRun', () => {
  it.each(['mutation', 'refresh', 'stale refresh after mutation', 'owner change'])('reconciles a hidden %s on owner verification', async action => {
    vi.useFakeTimers();
    const response = Promise.withResolvers<Response>();
    const stale = action === 'stale refresh after mutation' ? Promise.withResolvers<Response>() : null;
    const commands: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const { command } = parsePhase1Call(init);
      commands.push(command);
      if (commands.length === 2 && stale) return stale.promise;
      if (commands.length === (stale ? 3 : 2)) return response.promise;
      return jsonResponse({ run: makeRun({ revision: command === 'sync' ? 3 : 1 }) });
    });
    let latest!: UseScenarioRunResult;
    function Harness() {
      latest = useScenarioRun({ scenarioId: 'black-friday', runId: RUN_ID_1, active: true, locale: 'en',
        t: msg => msg, onRunCreated: vi.fn(), onToast: vi.fn() });
      return <div>{latest.run?.revision}/{latest.pendingJobs}</div>;
    }
    const render = (mode: 'hidden' | 'visible', owner = 1) => act(async () => {
      root.render(<Activity key={owner} mode={mode}><Harness /></Activity>);
    });
    await render('visible');
    expect(container.textContent).toBe('1/0');
    const earlierRead = stale && latest.refresh();
    let pending!: Promise<unknown>;
    await act(async () => {
      pending = action === 'refresh' ? latest.refresh() : latest.mutate('brief', 'update_brief');
    });
    const started = ['get', ...(stale ? ['get'] : []), action === 'refresh' ? 'get' : 'update_brief'];
    expect(commands).toEqual(started);
    await render('hidden');
    const run = makeRun({ revision: 2 });
    run.steps['product-images'].iterations.push({
      id: ITER_ID_1, number: 1, createdAt: 0, source: 'generated', inputs: [], outputs: [],
      job: { jobId: 'job-1', state: 'running', modality: 'image', model: 'fixture' },
    });
    await act(async () => {
      response.resolve(jsonResponse({ run }));
      await pending;
      stale?.resolve(jsonResponse({ run: makeRun() }));
      await earlierRead;
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(commands).toEqual(started);
    const switched = action === 'owner change';
    await render('visible', switched ? 2 : 1);
    expect(container.textContent).toBe(switched ? '1/0' : '2/1');
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(commands.slice(started.length)).toEqual([switched ? 'get' : 'sync']);
    expect(container.textContent).toBe(switched ? '1/0' : '3/0');
  });

  it('allows fresh edits after guest sign-in without reviving the previous writer', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse({ run: makeRun() }));
    let latest!: UseScenarioRunResult;
    function Harness() {
      latest = useScenarioRun({ scenarioId: 'black-friday', runId: null, active: true, locale: 'en',
        resumeLatest: false, t: msg => msg, onRunCreated: vi.fn(), onToast: vi.fn() });
      return null;
    }
    await act(async () => root.render(<Harness />));
    const previous = latest.mutate;
    try {
      setPrivateSwrIdentity({ userId: 'first', workspaceId: 'one' });
      await act(async () => root.render(<Harness />));
      await act(async () => { await expect(previous('old', 'update_brief')).rejects.toMatchObject({ name: 'AbortError' }); });
      await act(async () => { await latest.mutate('fresh', 'update_brief', { brief: { idea: 'Fresh' } }); });
      expect(fetch.mock.calls.map(([, init]) => parsePhase1Call(init).command)).toEqual(['create', 'update_brief']);
    } finally {
      setPrivateSwrIdentity(null);
    }
  });

  it.each(['blank draft', 'new run', 'brief flush'])('does not publish a pending %s over an explicitly selected run', async action => {
    const flush = Promise.withResolvers<string | undefined>();
    const create = Promise.withResolvers<Response>();
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const { command, args } = parsePhase1Call(init);
      if (command === 'create') return create.promise;
      return jsonResponse({ run: makeRun({ id: String(args.runId) }) });
    });
    const onRunCreated = vi.fn();
    let latest!: UseScenarioRunResult;
    function Harness({ runId }: { runId: string | null }) {
      latest = useScenarioRun({ scenarioId: 'black-friday', runId, active: true, locale: 'en', resumeLatest: false,
        t: msg => msg, onRunCreated, onToast: vi.fn(), briefSaveRef: { current: action === 'brief flush' ? () => flush.promise : null } });
      return null;
    }
    await act(async () => root.render(<Harness runId={null} />));
    let pending!: Promise<unknown>;
    await act(async () => {
      pending = action === 'blank draft' ? latest.mutate('brief', 'update_brief', { brief: { idea: 'Private' } }) : latest.startNewRun();
    });
    await act(async () => root.render(<Harness runId={RUN_ID_2} />));
    expect(latest.run?.id).toBe(RUN_ID_2);
    await act(async () => {
      flush.resolve(undefined);
      create.resolve(jsonResponse({ run: makeRun({ id: RUN_ID_1 }) }));
      if (action === 'blank draft') await expect(pending).resolves.toMatchObject({ run: { id: RUN_ID_1 } });
      else await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    });
    expect(onRunCreated).not.toHaveBeenCalled();
    expect(latest.run?.id).toBe(RUN_ID_2);
    const calls = fetch.mock.calls.map(([, init]) => parsePhase1Call(init));
    if (action === 'blank draft') {
      expect(calls.map(call => call.command)).toEqual(['create', 'get', 'update_brief']);
      expect(calls[2].args).toMatchObject({ runId: RUN_ID_1, expectedRevision: 1, brief: { idea: 'Private' } });
    } else {
      expect(calls.map(call => call.command)).toEqual(action === 'brief flush' ? ['get'] : ['create', 'get']);
    }
  });

  it('keeps the generation ID when the workspace changes during the replay check', async () => {
    let owner = 'first';
    vi.spyOn(session, 'readPrivateView').mockImplementation(() => ({ owner, revision: 0, masked: false, guest: false }));
    const requests: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const { command, args } = parsePhase1Call(init);
      if (command === 'get') {
        if (!requests.length) return jsonResponse({ run: makeRun() });
        if (requests.length === 2) owner = 'other';
      } else {
        requests.push(args);
        if (requests.length === 1) throw new TypeError('Response lost');
      }
      return generationResponse(makeRun({ revision: 2 }), requests[0]);
    });
    let latest!: UseScenarioRunResult;
    renderHook({ scenarioId: 'black-friday', runId: RUN_ID_1, active: true, locale: 'en', t: msg => msg,
      onRunCreated: vi.fn(), onToast: vi.fn() }, value => { latest = value; });
    await act(async () => {});
    const generate = () => latest.mutate('generate', 'generate', { stepId: 'product-images', prompt: 'Tote' });
    await act(async () => { await expect(generate()).rejects.toThrow('Response lost'); });
    await act(async () => { await expect(generate()).rejects.toMatchObject({ name: 'AbortError' }); });
    expect(latest.run?.revision).toBe(1);
    owner = 'first';
    await act(async () => { await expect(generate()).resolves.toMatchObject({ job: { id: 'job-1' } }); });
    expect(requests).toEqual([requests[0], requests[0], requests[0]]);
  });

  it('retries an accepted generation after visiting another run without submitting a second job', async () => {
    const requests: Record<string, unknown>[] = [];
    const jobs = new Set<string>();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const { command, args } = parsePhase1Call(init);
      const id = String(args.runId);
      if (command === 'get') return jsonResponse({ run: makeRun({ id, revision: id === RUN_ID_1 && jobs.size ? 2 : 1 }) });
      requests.push(args);
      if (id === RUN_ID_1 && !jobs.has(String(args.requestId))) {
        jobs.add(String(args.requestId));
        throw new TypeError('Response lost');
      }
      return generationResponse(makeRun({ id, revision: 2 }), args);
    });
    let latest!: UseScenarioRunResult;
    function Harness({ runId }: { runId: string }) {
      latest = useScenarioRun({ scenarioId: 'black-friday', runId, active: true, locale: 'en',
        t: msg => msg, onRunCreated: vi.fn(), onToast: vi.fn() });
      return null;
    }
    const open = (runId: string) => act(async () => {
      root.render(<Harness key={getPrivateAccountLeaveEpoch()} runId={runId} />);
    });
    const generate = (prompt = 'Tote') => latest.mutate('generate:product-images', 'generate', {
      stepId: 'product-images', modality: 'image', model: 'fixture', prompt, parameters: { size: 'square' },
    });
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'one' });
    try {
      await open(RUN_ID_1);
      await act(async () => { await expect(generate()).rejects.toThrow('Response lost'); });
      await open(RUN_ID_2);
      await act(async () => { await generate(); });
      expect(requests[1].requestId).not.toBe(requests[0].requestId);
      await open(RUN_ID_1);
      await act(async () => { await generate(); });
      expect(requests[0].requestId).toMatch(/^mut-/);
      expect(requests[2]).toEqual(requests[0]);
      expect(jobs.size).toBe(1);

      await act(async () => { await expect(generate()).rejects.toThrow('Response lost'); });
      await act(async () => { await expect(generate('Backpack')).rejects.toThrow('Response lost'); });
      expect(requests[4].requestId).not.toBe(requests[3].requestId);
      await open(RUN_ID_2);
      setPrivateSwrIdentity({ userId: 'first', workspaceId: 'two' });
      await act(async () => { await expect(generate('Backpack')).rejects.toMatchObject({ name: 'AbortError' }); });
      await open(RUN_ID_1);
      await act(async () => { await expect(generate('Backpack')).rejects.toThrow('Response lost'); });
      expect(requests[5].requestId).not.toBe(requests[4].requestId);
      expect(jobs.size).toBe(4);
    } finally {
      setPrivateSwrIdentity(null);
    }
  });

  it.each([
    'add_iteration', 'update_step', 'create_page', 'embed_image', 'link_design', 'create_motion', 'link_motion',
    'add_pool', 'update_pool', 'remove_pool', 'update_run', 'update_brief', 'cancel', 'promote', 'generate',
  ] as const)('uses the correct %s request after a lost response and refresh', async command => {
    const run = makeRun();
    const writes: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const request = parsePhase1Call(init);
      if (request.command === 'get') return jsonResponse({ run });
      const args = request.args;
      writes.push(args);
      if (writes.length === 1) {
        run.revision++;
        throw new TypeError('Response lost');
      }
      if (args.requestId === writes[0].requestId) {
        if (args.expectedRevision !== writes[0].expectedRevision) return jsonResponse({ error: 'INVALID_ARGUMENT: changed revision' }, 400);
      } else run.revision++;
      return command === 'generate' ? generationResponse(run, args) : jsonResponse({ run });
    });
    let latest!: UseScenarioRunResult;
    renderHook({ scenarioId: 'black-friday', runId: run.id, active: true, locale: 'en', t: msg => msg,
      onRunCreated: vi.fn(), onToast: vi.fn() }, value => { latest = value; });
    await act(async () => {});
    const save = () => latest.mutate('save', command, { stepId: 'brief' });
    await act(async () => { await expect(save()).rejects.toThrow('Response lost'); });
    await act(async () => { await latest.refresh(); });
    await act(async () => { await save(); });
    expect(writes[0]).toMatchObject({ expectedRevision: 1, requestId: expect.stringMatching(/^mut-/) });
    if (['update_step', 'update_pool', 'remove_pool', 'update_run', 'update_brief', 'cancel', 'promote'].includes(command)) {
      expect(writes[1].requestId).not.toBe(writes[0].requestId);
      expect(writes[1].expectedRevision).toBe(2);
      expect(run.revision).toBe(3);
    } else {
      expect(writes[1]).toEqual(writes[0]);
      expect(run.revision).toBe(2);
    }
  });

  it('keeps an unresolved generation when a different prompt conflicts', async () => {
    const run = makeRun();
    const writes: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const { command, args } = parsePhase1Call(init);
      if (command === 'get') return jsonResponse({ run });
      writes.push(args);
      if (writes.length === 1) {
        run.revision++;
        throw new TypeError('Response lost');
      }
      if (args.prompt === 'Backpack') return jsonResponse({ error: 'SCENARIO_CONFLICT: stale' }, 400);
      return generationResponse(run, args);
    });
    let latest!: UseScenarioRunResult;
    renderHook({ scenarioId: 'black-friday', runId: run.id, active: true, locale: 'en', t: msg => msg,
      onRunCreated: vi.fn(), onToast: vi.fn() }, value => { latest = value; });
    await act(async () => {});
    const generate = (prompt: string) => latest.mutate('generate', 'generate', { stepId: 'product-images', prompt });
    await act(async () => { await expect(generate('Tote')).rejects.toThrow('Response lost'); });
    await act(async () => { await expect(generate('Backpack')).rejects.toMatchObject({ code: 'SCENARIO_CONFLICT' }); });
    await act(async () => { await generate('Tote'); });
    expect(writes[1].requestId).not.toBe(writes[0].requestId);
    expect(writes[2]).toEqual(writes[0]);
  });

  it.each([
    ['page', 'update_step', 'create_page'], ['media', 'add_pool', 'add_iteration'],
    ['pool', 'add_pool', 'add_pool'], ['script', 'add_iteration', 'add_iteration'],
  ] as const)('keeps chained %s writes on the outgoing run and advances only its revision', async (intent, first, second) => {
    const release = Promise.withResolvers<void>();
    const writes: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const { command, args } = parsePhase1Call(init);
      if (command === 'get') return jsonResponse({ run: makeRun({ id: String(args.runId), revision: args.runId === RUN_ID_1 ? 1 : 7 }) });
      writes.push(args);
      await release.promise;
      return jsonResponse({ run: makeRun({ revision: writes.length + 1 }) });
    });
    let latest!: UseScenarioRunResult;
    function Harness({ runId }: { runId: string }) {
      latest = useScenarioRun({ scenarioId: 'black-friday', runId, active: true, locale: 'en',
        t: msg => msg, onRunCreated: vi.fn(), onToast: vi.fn() });
      return null;
    }
    await act(async () => root.render(<Harness runId={RUN_ID_1} />));
    const { mutate } = latest;
    let pending!: Promise<unknown>;
    await act(async () => {
      pending = mutate(intent, first, {}).then(() => mutate(intent, second, {}));
    });
    await act(async () => root.render(<Harness runId={RUN_ID_2} />));
    await act(async () => { release.resolve(); await pending; });
    expect(writes.map(write => [write.runId, write.expectedRevision])).toEqual([[RUN_ID_1, 1], [RUN_ID_1, 2]]);
    expect(latest.run).toMatchObject({ id: RUN_ID_2, revision: 7 });
  });

  it('uses a new brief request ID when explicitly saving against a refreshed base', async () => {
    const run = makeRun();
    const saves: Record<string, unknown>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const { command, args } = parsePhase1Call(init);
      if (command === 'update_brief') {
        if (saves.length && args.requestId === saves[0].requestId && args.expectedRevision !== saves[0].expectedRevision) {
          return jsonResponse({ error: 'INVALID_ARGUMENT: different arguments' }, 400);
        }
        saves.push(args);
        run.brief = { productName: 'Tote' };
        run.revision++;
        if (saves.length === 1) throw new TypeError('Response lost');
      }
      return jsonResponse({ run });
    });
    let latest!: UseScenarioRunResult;
    renderHook({ scenarioId: 'black-friday', runId: RUN_ID_1, active: true, locale: 'en', t: msg => msg,
      onRunCreated: vi.fn(), onToast: vi.fn() }, value => { latest = value; });
    await act(async () => {});
    const save = () => latest.mutate('brief-autosave', 'update_brief', { brief: { productName: 'Tote' }, expectedRevision: latest.run?.revision });
    await act(async () => { await expect(save()).rejects.toThrow('Response lost'); });
    await act(async () => { await latest.refresh(); });
    await act(async () => { await save(); });
    expect(saves.map(save => save.expectedRevision)).toEqual([1, 2]);
    expect(saves[1].requestId).not.toBe(saves[0].requestId);
  });

  it.each(['create', 'export'])('reuses an unresolved %s request for the same input', async command => {
    const requests: unknown[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const request = parsePhase1Call(init);
      if (request.command === 'get') return jsonResponse({ run: makeRun() });
      requests.push(request);
      if (requests.length === 1) throw new TypeError('Response lost');
      return jsonResponse({ run: makeRun({ id: RUN_ID_2 }) });
    });
    let latest!: UseScenarioRunResult;
    renderHook({ scenarioId: 'black-friday', runId: RUN_ID_1, active: true, locale: 'en',
      t: msg => msg, onRunCreated: vi.fn(), onToast: vi.fn() }, value => { latest = value; });
    await act(async () => {});
    const submit = () => command === 'create' ? latest.startNewRun() : latest.mutate('export-bundle', 'export', {});
    await act(async () => { await expect(submit()).rejects.toThrow('Response lost'); });
    await act(async () => { await submit(); });
    expect(requests).toEqual([requests[0], requests[0]]);
  });

  it('reads a saved run again after visiting a blank draft without replacing a newer revision', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const { command } = parsePhase1Call(init);
      return jsonResponse({ run: makeRun({ revision: command === 'get' ? 1 : 2 }) });
    });
    let latest!: UseScenarioRunResult;
    const stable = { t: (msg: string) => msg, onRunCreated: vi.fn(), onToast: vi.fn() };
    function Harness({ runId }: { runId: string | null }) {
      latest = useScenarioRun({ scenarioId: 'black-friday', runId, active: true, locale: 'en', resumeLatest: false, ...stable });
      return null;
    }
    const open = (runId: string | null) => act(async () => { root.render(<Harness runId={runId} />); });
    await open(RUN_ID_1);
    expect(latest.run?.id).toBe(RUN_ID_1);
    const saved = latest;
    await act(async () => { await latest.mutate('rename', 'update_run', { changes: { title: 'New' } }); });
    await open(null);
    expect(latest.run).toBeNull();
    expect(latest.edits).not.toBe(saved.edits);
    expect(saved.isSelected()).toBe(false);
    await open(RUN_ID_1);
    expect(saved.isSelected()).toBe(true);
    expect(latest.edits).toBe(saved.edits);
    expect(latest).toMatchObject({ run: { id: RUN_ID_1, revision: 2 }, loading: false });
    expect(fetch.mock.calls.map(([, init]) => parsePhase1Call(init).command)).toEqual(['get', 'update_run', 'get']);
  });

  it('keeps identical polls stable but shows job progress at the same revision', async () => {
    const run = makeRun();
    const job = { jobId: 'job-1', state: 'running', phase: 'preparing', modality: 'image', model: 'fixture' } as const;
    run.steps['product-images'].iterations.push({
      id: ITER_ID_1, number: 1, source: 'generated', createdAt: 0, inputs: [], outputs: [], job,
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse({ run }));
    let latest!: UseScenarioRunResult;
    renderHook({ scenarioId: 'black-friday', runId: run.id, active: false, locale: 'en',
      t: msg => msg, onRunCreated: vi.fn(), onToast: vi.fn() }, value => { latest = value; });
    await act(async () => {});
    const initial = latest;
    await act(async () => latest.refresh());
    expect(latest).toBe(initial);
    run.steps['product-images'].iterations[0].job = { ...job, phase: 'rendering' };
    await act(async () => latest.refresh());
    expect(latest.run?.steps['product-images'].iterations[0].job?.phase).toBe('rendering');
  });

  it('surfaces a newly failed media job once without repeating the toast on refresh', async () => {
    let responseRun = makeRun();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse({ run: responseRun }));
    const onToast = vi.fn();
    let latest!: UseScenarioRunResult;
    renderHook({ scenarioId: 'black-friday', runId: RUN_ID_1, active: true, locale: 'en', t: msg => msg,
      onRunCreated: vi.fn(), onToast }, value => { latest = value; });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    responseRun = structuredClone(responseRun);
    responseRun.steps['product-images'].iterations = [{ id: ITER_ID_1, number: 1, source: 'generated', createdAt: 0, inputs: [], outputs: [], job: { jobId: 'balance-job', model: 'fixture', modality: 'image', state: 'failed', error: 'Insufficient balance' } }];
    responseRun.steps['product-images'].activeIterationId = ITER_ID_1;
    await act(async () => { await latest.refresh(); await latest.refresh(); });
    expect(onToast).toHaveBeenCalledExactlyOnceWith('Insufficient balance', 'error', 'feedback');
    expect(latest.run?.steps['product-images'].iterations[0].job?.state).toBe('failed');
  });

  it('propagates read errors to task reconciliation while passive refresh remains quiet', async () => {
    const run = makeRun();
    let failRead = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const { command } = parsePhase1Call(init);
      if (command === 'get' && !failRead) return jsonResponse({ run });
      return jsonResponse({ error: 'WORKFLOW_READ_BLOCKED: unavailable' }, 503);
    });
    let latest!: UseScenarioRunResult;
    renderHook({ scenarioId: 'black-friday', runId: RUN_ID_1, active: true, locale: 'en', t: msg => msg,
      onRunCreated: vi.fn(), onToast: vi.fn() }, value => { latest = value; });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(latest.run?.id).toBe(RUN_ID_1);
    failRead = true;
    await expect(latest.refresh({ throwOnError: true })).rejects.toThrow(/unavailable/);
    await expect(latest.refresh()).resolves.toBeUndefined();
    expect(latest.run?.id).toBe(RUN_ID_1);
  });

  it('enters draft mode when no recent run exists and lazily creates a run on first mutation', async () => {
    const createdRun = makeRun({ id: RUN_ID_1, revision: 1 });
    const updatedRun = makeRun({ id: RUN_ID_1, revision: 2, brief: { productName: 'Weekender Tote' } });
    const calls: { command: string; args: Record<string, unknown> }[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const parsed = parsePhase1Call(init);
      calls.push(parsed);
      if (parsed.command === 'list') return jsonResponse({ runs: [], nextOffset: null });
      if (parsed.command === 'create') return jsonResponse({ run: createdRun });
      if (parsed.command === 'update_brief') return jsonResponse({ run: updatedRun });
      return jsonResponse({ error: 'UNSUPPORTED: unexpected' }, 400);
    });

    const onRunCreated = vi.fn();
    const onToast = vi.fn();
    let latest!: UseScenarioRunResult;

    renderHook(
      {
        scenarioId: 'black-friday',
        runId: null,
        active: true,
        locale: 'en',
        t: msg => msg,
        onRunCreated,
        onToast,
      },
      value => {
        latest = value;
      },
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(latest.loading).toBe(false);
    expect(latest.run).toBeNull();
    expect(onRunCreated).not.toHaveBeenCalled();

    await act(async () => {
      await latest.mutate('brief', 'update_brief', { brief: { productName: 'Weekender Tote' } });
    });

    expect(calls.map(c => c.command)).toEqual(['list', 'create', 'update_brief']);
    expect(onRunCreated).toHaveBeenCalledWith(RUN_ID_1, true);
    expect(latest.run?.revision).toBe(2);
    expect(calls[2].args.runId).toBe(RUN_ID_1);
    expect(calls[2].args.expectedRevision).toBe(1);
    expect(typeof calls[2].args.requestId).toBe('string');
  });

  it('auto-resumes a recent run updated within 14 days and shows a toast with a New run action', async () => {
    const recentRun = makeRun({ id: RUN_ID_1, updatedAt: Date.now() - 1000 * 60 * 60 });
    const freshRun = makeRun({ id: RUN_ID_2, title: 'Fresh run' });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const parsed = parsePhase1Call(init);
      if (parsed.command === 'list') {
        return jsonResponse({ runs: [makeSummary(recentRun)], nextOffset: null });
      }
      if (parsed.command === 'get') return jsonResponse({ run: recentRun });
      if (parsed.command === 'create') return jsonResponse({ run: freshRun });
      return jsonResponse({ error: 'UNSUPPORTED: unexpected' }, 400);
    });

    const onRunCreated = vi.fn();
    const onToast = vi.fn();
    let latest!: UseScenarioRunResult;

    renderHook(
      {
        scenarioId: 'black-friday',
        runId: null,
        active: true,
        locale: 'en',
        t: msg => msg,
        onRunCreated,
        onToast,
      },
      value => {
        latest = value;
      },
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(latest.run?.id).toBe(RUN_ID_1);
    expect(onRunCreated).toHaveBeenCalledWith(RUN_ID_1, true);
    expect(onToast).toHaveBeenCalledWith(
      'Resumed your latest draft',
      'info',
      'feedback',
      expect.objectContaining({ label: 'New draft' }),
    );

    // Invoking the toast action starts a brand new run.
    const toastAction = onToast.mock.calls[0][3] as { onClick: () => Promise<void> };
    await act(async () => {
      await toastAction.onClick();
    });
    expect(latest.run?.id).toBe(RUN_ID_2);
    expect(onRunCreated).toHaveBeenLastCalledWith(RUN_ID_2, false);
  });

  it('refetches latest run, shows conflict toast, starts a new request on retry, and rethrows SCENARIO_CONFLICT', async () => {
    const initialRun = makeRun({ id: RUN_ID_1, revision: 2 });
    const latestRun = makeRun({ id: RUN_ID_1, revision: 4, title: 'Changed elsewhere' });
    const finalRun = makeRun({ id: RUN_ID_1, revision: 5, title: 'My rename' });
    const seenRequests: Record<string, unknown>[] = [];
    let updateAttempts = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const parsed = parsePhase1Call(init);
      if (parsed.command === 'get') {
        return jsonResponse({ run: updateAttempts === 0 ? initialRun : latestRun });
      }
      if (parsed.command === 'update_run') {
        updateAttempts += 1;
        seenRequests.push(parsed.args);
        if (updateAttempts === 1) {
          return jsonResponse(
            { error: 'SCENARIO_CONFLICT: Expected revision 2, currentRevision is 4' },
            400,
          );
        }
        return jsonResponse({ run: finalRun });
      }
      return jsonResponse({ error: 'UNSUPPORTED: unexpected' }, 400);
    });

    const onToast = vi.fn();
    let latest!: UseScenarioRunResult;

    renderHook(
      {
        scenarioId: 'black-friday',
        runId: RUN_ID_1,
        active: true,
        locale: 'en',
        t: msg => msg,
        onRunCreated: vi.fn(),
        onToast,
      },
      value => {
        latest = value;
      },
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latest.run?.revision).toBe(2);

    await act(async () => {
      await expect(
        latest.mutate('rename-run', 'update_run', { changes: { title: 'My rename' } }),
      ).rejects.toMatchObject({ code: 'SCENARIO_CONFLICT' });
    });

    expect(onToast).toHaveBeenCalledWith(
      'This workflow changed elsewhere. Showing the latest version.',
      'error',
      'feedback',
    );
    expect(latest.run?.revision).toBe(4);
    expect(latest.run?.title).toBe('Changed elsewhere');

    // A conflict rejected the first write. The next click uses the refreshed base.
    await act(async () => {
      await latest.mutate('rename-run', 'update_run', { changes: { title: 'My rename' } });
    });
    expect(seenRequests.map(request => request.expectedRevision)).toEqual([2, 4]);
    expect(seenRequests[1].requestId).not.toBe(seenRequests[0].requestId);
    expect(latest.run?.revision).toBe(5);
  });

  it('does not sync generated assets into a retained draft from another workspace', async () => {
    vi.useFakeTimers();
    const run = makeRun();
    run.steps['product-images'].iterations.push({
      id: ITER_ID_1, number: 1, createdAt: Date.now(), source: 'generated', inputs: [], outputs: [],
      job: { jobId: 'job-1', state: 'running', modality: 'image', model: 'test-model' },
    });
    const network = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => jsonResponse({ run }));
    let latest!: UseScenarioRunResult;
    setPrivateSwrIdentity({ userId: 'one', workspaceId: 'personal' });
    try {
      renderHook({
        scenarioId: 'black-friday', runId: run.id, active: true, locale: 'en', t: msg => msg,
        onRunCreated: vi.fn(), onToast: vi.fn(),
      }, value => { latest = value; });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(latest.pendingJobs).toBe(1);
      setPrivateSwrIdentity({ userId: 'one', workspaceId: 'team' });
      await act(async () => {
        await latest.refresh();
        await vi.advanceTimersByTimeAsync(2500);
      });
      expect(network.mock.calls.map(([, init]) => parsePhase1Call(init).command)).toEqual(['get']);
    } finally {
      setPrivateSwrIdentity(null);
    }
  });

  it('polls sync every 2500ms while pendingJobs > 0 and stops when hidden or completed', async () => {
    vi.useFakeTimers();

    const runningRun = makeRun({ id: RUN_ID_1, revision: 1 });
    runningRun.steps['product-images'].iterations.push({
      id: ITER_ID_1,
      number: 1,
      createdAt: Date.now(),
      source: 'generated',
      inputs: [],
      outputs: [],
      job: {
        jobId: 'job-1',
        state: 'running',
        modality: 'image',
        model: 'test-model',
      },
    });

    const completedRun = makeRun({ id: RUN_ID_1, revision: 2 });
    completedRun.steps['product-images'].iterations.push({
      id: ITER_ID_1,
      number: 1,
      createdAt: Date.now(),
      source: 'generated',
      inputs: [],
      outputs: [],
      job: {
        jobId: 'job-1',
        state: 'completed',
        modality: 'image',
        model: 'test-model',
      },
    });

    let syncCount = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const parsed = parsePhase1Call(init);
      if (parsed.command === 'get') return jsonResponse({ run: runningRun });
      if (parsed.command === 'sync') {
        syncCount += 1;
        return jsonResponse({ run: syncCount >= 2 ? completedRun : runningRun });
      }
      return jsonResponse({ error: 'UNSUPPORTED: unexpected' }, 400);
    });

    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });

    let latest!: UseScenarioRunResult;
    renderHook(
      {
        scenarioId: 'black-friday',
        runId: RUN_ID_1,
        active: true,
        locale: 'en',
        t: msg => msg,
        onRunCreated: vi.fn(),
        onToast: vi.fn(),
      },
      value => {
        latest = value;
      },
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latest.pendingJobs).toBe(1);

    // First interval tick polls sync.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(syncCount).toBe(1);

    // Hide document: polling pauses.
    visibility = 'hidden';
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(syncCount).toBe(1);

    // Become visible again: immediate sync completes the job and stops polling.
    visibility = 'visible';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(syncCount).toBe(2);
    expect(latest.pendingJobs).toBe(0);

    // Further timer ticks do not poll anymore.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(syncCount).toBe(2);
  });

  it('refreshes the active run when the window regains focus', async () => {
    const rev1 = makeRun({ id: RUN_ID_1, revision: 1, title: 'Tab 1' });
    const rev2 = makeRun({ id: RUN_ID_1, revision: 2, title: 'Updated in Tab 2' });
    let getCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const parsed = parsePhase1Call(init);
      if (parsed.command === 'get') {
        getCount += 1;
        return jsonResponse({ run: getCount === 1 ? rev1 : rev2 });
      }
      return jsonResponse({ error: 'UNSUPPORTED: unexpected' }, 400);
    });

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });

    let latest!: UseScenarioRunResult;
    renderHook(
      {
        scenarioId: 'black-friday',
        runId: RUN_ID_1,
        active: true,
        locale: 'en',
        t: msg => msg,
        onRunCreated: vi.fn(),
        onToast: vi.fn(),
      },
      value => {
        latest = value;
      },
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latest.run?.title).toBe('Tab 1');

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latest.run?.title).toBe('Updated in Tab 2');
    expect(getCount).toBe(2);
  });

  it('refreshes the active run when visibilitychange restores visible state without pending jobs', async () => {
    const rev1 = makeRun({ id: RUN_ID_1, revision: 1, title: 'Initial title' });
    const rev2 = makeRun({ id: RUN_ID_1, revision: 2, title: 'Updated while hidden' });
    let getCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const parsed = parsePhase1Call(init);
      if (parsed.command === 'get') {
        getCount += 1;
        return jsonResponse({ run: getCount === 1 ? rev1 : rev2 });
      }
      return jsonResponse({ error: 'UNSUPPORTED: unexpected' }, 400);
    });

    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });

    let latest!: UseScenarioRunResult;
    renderHook(
      {
        scenarioId: 'black-friday',
        runId: RUN_ID_1,
        active: true,
        locale: 'en',
        t: msg => msg,
        onRunCreated: vi.fn(),
        onToast: vi.fn(),
      },
      value => {
        latest = value;
      },
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latest.run?.title).toBe('Initial title');
    expect(getCount).toBe(1);

    // Becoming hidden should not trigger a refresh.
    visibility = 'hidden';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(getCount).toBe(1);

    // Becoming visible again refreshes the run via scenarioClient.get.
    visibility = 'visible';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getCount).toBe(2);
    expect(latest.run?.title).toBe('Updated while hidden');
  });
});
