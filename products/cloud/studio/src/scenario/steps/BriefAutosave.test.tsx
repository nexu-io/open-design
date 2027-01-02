// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ScenarioError, ScenarioRuns, scenarioOperation, type ScenarioHost } from '../../../../gateway/scenario-runs';
import type { ScenarioReceipt } from '../../../../src/contracts/scenario-store';
import { useScenarioRun, type UseScenarioRunResult } from '../useScenarioRun';
import { findUpstreamScript } from './mediaStepParams';
import { BriefStep } from './BriefStep';
import { createStepProps, mountStep, setFieldValue } from './stepTestHelpers';

vi.mock('../../../../design-projects', () => ({}));
vi.mock('../../../../gateway/scenario-bundle', () => ({}));
vi.mock('../../../../phase1-versions', () => ({}));
vi.mock('../../motion/useIntegrationInfo', () => ({ useIntegrationInfo: () => ({ info: null }) }));
vi.mock('../../motion/useMediaCatalog', () => ({ useMediaCatalog: () => ({ catalog: null }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function editor(scenarioId: 'black-friday' | 'ai-influencer' = 'black-friday') {
  vi.useFakeTimers();
  const records = new Map<string, Record<string, unknown>>();
  const receipts = new Map<string, ScenarioReceipt>();
  const failure: { at: 'save' | 'receipt' | 'response' | '' } = { at: '' };
  const runs = new ScenarioRuns('/fixture', undefined, undefined, {
    list: async () => [...records.values()],
    read: async id => structuredClone(records.get(id) ?? null),
    save: async run => {
      if (failure.at === 'save') throw new TypeError('Workflow not saved');
      records.set(run.id, structuredClone(run));
    },
    readReceipt: async (scope, id) => receipts.get(scope + id) ?? null,
    writeReceipt: async (scope, id, receipt) => {
      if (failure.at === 'receipt') throw new TypeError('Receipt not recorded');
      receipts.set(scope + id, structuredClone(receipt));
    },
    withLock: work => work(),
    bundles: {} as never,
  });
  const { run } = await runs.create({
    requestId: 'first', scenarioId, brief: scenarioId === 'black-friday' ? { productName: 'Original' } : {},
  });
  const jobs = new Map<string, string>();
  const host = {
    assets: async (input: Record<string, unknown>) => {
      const requestId = String(input.requestId);
      if (!jobs.has(requestId)) jobs.set(requestId, `job-${jobs.size + 1}`);
      return { job: { id: jobs.get(requestId), state: 'queued' } };
    },
    origin: () => 'https://fixture.invalid',
  } as ScenarioHost;
  const requests: { command: string; requestId: string; expectedRevision: number }[] = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body)).arguments.scenario;
    requests.push(request);
    try {
      const result = await scenarioOperation(runs, request, host);
      if (failure.at === 'response') throw new TypeError('Response lost');
      return Response.json(result);
    } catch (error) {
      if (!(error instanceof ScenarioError)) throw error;
      return Response.json({ error: error.message, applied: error.applied }, { status: 400 });
    }
  });

  let api!: UseScenarioRunResult;
  function Editor() {
    api = useScenarioRun({ scenarioId, runId: run.id, active: true, locale: 'en',
      t: message => message, onRunCreated: vi.fn(), onToast: vi.fn() });
    if (!api.run) return null;
    const { props } = createStepProps(scenarioId, 'brief', { run: api.run });
    return <BriefStep {...props} run={api.run} api={api} renderExportMenu={() => null} />;
  }
  const mounted = await mountStep(<Editor />);
  const field = () => mounted.container.querySelector<HTMLInputElement>('#brief-black-friday-productName')!;
  return {
    failure, requests, jobs, unmount: mounted.unmount,
    stored: async () => (await runs.get(run.id)).run,
    change: (productName: string) => runs.updateBrief({
      runId: run.id, expectedRevision: run.revision, requestId: 'remote', brief: { productName },
    }),
    type: (text: string) => act(async () => { field().focus(); setFieldValue(field(), text); }),
    click: (label: string) => act(async () => {
      [...mounted.container.querySelectorAll('button')].find(button => button.textContent?.includes(label))!.click();
    }),
    refresh: () => act(async () => api.refresh()),
    generate: () => api.mutate('generate', 'generate', {
      stepId: 'product-images', modality: 'image', model: 'fixture', prompt: 'Tote',
    }),
    saveScript: (text: string) => api.mutate('brief-script-save', 'add_iteration', {
      stepId: 'brief', iteration: { source: 'manual', outputs: [{ type: 'script', text }] },
    }),
    remoteScript: () => runs.addIteration({ runId: run.id, expectedRevision: 2, requestId: 'remote',
      stepId: 'brief', iteration: { source: 'manual', outputs: [{ type: 'script', text: 'B' }] } }),
  };
}

it.each(['save', 'receipt'] as const)('keeps the generation ID across a conflict after a failed %s', async failure => {
  const page = await editor();
  try {
    page.failure.at = failure;
    await act(async () => { await expect(page.generate()).rejects.toThrow(); });
    page.failure.at = '';
    if (failure === 'save') await page.change('Remote');
    await act(async () => { await expect(page.generate()).rejects.toMatchObject({ code: 'SCENARIO_CONFLICT' }); });
    await act(async () => { await page.generate(); });
    const writes = page.requests.filter(request => request.command === 'generate');
    expect(writes.map(request => request.expectedRevision)).toEqual([1, 1, 2]);
    expect(new Set(writes.map(request => request.requestId)).size).toBe(1);
    expect(page.jobs.size).toBe(1);
    const run = await page.stored();
    expect(run.revision).toBe(3);
    // A missing receipt can record the same job twice. Only one job may be billed.
    expect(run.steps['product-images'].iterations.map(item => item.job?.jobId))
      .toEqual(failure === 'save' ? ['job-1'] : ['job-1', 'job-1']);
  } finally { await page.unmount(); }
});

it('saves the displayed value when a local edit returns to its original text', async () => {
  const page = await editor();
  try {
    await page.type('Temporary');
    await page.change('Remote');
    await page.type('Original');
    await page.refresh();
    // The first click reports the competing value. The second one replaces it.
    await page.click('Save version');
    expect((await page.stored()).brief.productName).toBe('Remote');
    await page.click('Save version');
    expect(page.requests.map(request => request.command)).toEqual(['get', 'get', 'update_brief', 'get', 'update_brief', 'add_iteration']);
    const run = await page.stored();
    expect(run.brief.productName).toBe('Original');
    expect(run.steps.brief.iterations[0].outputs[0]).toMatchObject({ values: { productName: 'Original' } });
  } finally { await page.unmount(); }
});

it('keeps the newer script active when retrying an accepted save after a lost response', async () => {
  const page = await editor('ai-influencer');
  try {
    page.failure.at = 'response';
    await act(async () => { await expect(page.saveScript('A')).rejects.toThrow('Response lost'); });
    page.failure.at = '';
    await page.remoteScript();
    await page.refresh();
    await act(async () => { await expect(page.saveScript('A')).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' }); });
    const writes = page.requests.filter(request => request.command === 'add_iteration');
    expect(writes.map(request => request.expectedRevision)).toEqual([1, 3]);
    expect(writes[1].requestId).toBe(writes[0].requestId);
    const run = await page.stored();
    expect(run.steps.brief.iterations).toHaveLength(2);
    expect(findUpstreamScript(run)).toBe('B');
  } finally { await page.unmount(); }
});
