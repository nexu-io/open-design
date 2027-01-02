// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ScenarioError, ScenarioRuns, scenarioOperation, type ScenarioHost } from '../../../../gateway/scenario-runs';
import type { ScenarioReceipt } from '../../../../src/contracts/scenario-store';
import { useScenarioRun, type UseScenarioRunResult } from '../useScenarioRun';
import { setPrivateSwrIdentity } from '../../motion/swrCache';
import { ScenarioStudioView } from '../ScenarioStudioView';
import { ScenarioAgentModeView } from '../ScenarioAgentModeView';
import { findUpstreamScript } from './mediaStepParams';
import { BriefStep } from './BriefStep';
import { createStepProps, mountStep, setFieldValue } from './stepTestHelpers';

vi.mock('../../../../design-projects', () => ({}));
vi.mock('../../../../gateway/scenario-bundle', () => ({}));
vi.mock('../../../../phase1-versions', () => ({}));
vi.mock('../../motion/useIntegrationInfo', () => ({ useIntegrationInfo: () => ({ info: null }) }));
vi.mock('../../motion/useMediaCatalog', () => ({
  useMediaCatalog: (active: boolean) => ({ catalog: active ? {
    status: { providers: [{ id: 'fal', available: true, enabled: true, configured: true }], routes: {} },
    models: [{ id: 'fal:fixture', provider: 'fal', modelId: 'fixture', modality: 'image', label: 'Fixture' }],
  } : null }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function editor(studio = false, scenarioId: 'black-friday' | 'ai-influencer' = 'black-friday') {
  vi.useFakeTimers();
  const network = { failReceipt: false, delay: '', lose: false as boolean | 'before' | 'body' | 'incomplete' | 503, holdResponse: false, release: Promise.withResolvers<void>() };
  const records = new Map<string, Record<string, unknown>>();
  const receipts = new Map<string, ScenarioReceipt>();
  const runs = new ScenarioRuns('/fixture', undefined, undefined, {
    list: async () => [...records.values()],
    read: async id => structuredClone(records.get(id) ?? null),
    save: async run => { records.set(run.id, structuredClone(run)); },
    readReceipt: async (scope, id) => receipts.get(scope + id) ?? null,
    writeReceipt: async (scope, id, receipt) => {
      if (scope.startsWith('update-brief:') && network.failReceipt) {
        network.failReceipt = false;
        throw new TypeError('Receipt not recorded');
      }
      receipts.set(scope + id, structuredClone(receipt));
    },
    withLock: work => work(),
    bundles: {} as never,
  });
  const create = async (requestId: string) => (await runs.create({
    requestId, scenarioId, brief: scenarioId === 'black-friday' ? { productName: 'Original' } : {},
  })).run.id;
  const a = await create('first');
  const b = await create('second');
  let state = 'queued';
  const dispatches: string[] = [];
  const assets = vi.fn(async ({ action, requestId, jobId }: Record<string, unknown>) => {
    if (action === 'generate') {
      dispatches.push(String(requestId));
      return { job: { id: `job-${dispatches.length}`, state: 'queued' } };
    }
    return { job: { id: String(jobId), state, libraryAssets: [{ assetId: String(jobId), versionId: 'v1' }] } };
  });
  const host = {
    assets, origin: () => 'https://fixture.invalid',
    resolveAsset: async () => ({ asset: { id: 'tote', modality: 'image' }, version: { id: 'v1' } }),
  } as ScenarioHost;
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body)).arguments.scenario;
    calls.push(request.command);
    if (network.delay === request.command) await network.release.promise;
    if (network.lose === 'before') {
      network.lose = false;
      throw new TypeError('Request lost');
    }
    let response: Response;
    try {
      response = Response.json(await scenarioOperation(runs, request, host));
    } catch (error) {
      if (!(error instanceof ScenarioError)) throw error;
      response = Response.json({ error: error.message, applied: error.applied }, { status: 400 });
    }
    if (network.lose) {
      const lost = network.lose;
      network.lose = false;
      if (lost === 'incomplete') {
        const { run } = await runs.get(a);
        run.steps[request.stepId].iterations = [];
        return Response.json({ run });
      }
      if (lost === 503) return Response.json({ applied: 'unknown' }, { status: 503 });
      if (lost === 'body') return new Response(null);
      if (network.holdResponse) await network.release.promise;
      throw new TypeError('Response lost');
    }
    if (network.holdResponse && ['add_iteration', 'update_brief'].includes(request.command)) await network.release.promise;
    return response;
  });
  const copy = vi.fn(async () => true);
  const onToast = vi.fn();
  const stepToast = vi.fn(() => 1);
  let api!: UseScenarioRunResult;
  function Editor({ runId, mode }: { runId: string; mode?: 'studio' | 'agent' }) {
    api = useScenarioRun({ scenarioId, runId, active: true, locale: 'en',
      t: message => message, onRunCreated: vi.fn(), onToast });
    if (api.loading || api.run?.id !== runId) return null;
    const { props } = createStepProps(scenarioId, 'brief', { run: api.run });
    if (mode === 'agent') return <ScenarioAgentModeView scenario={api.scenario} run={api.run} api={api} toast={props.toast}
      activeStep={props.step} briefSaveRef={{ current: null }} integration={null} poolItems={[]} highlightedIds={new Set()}
      onRefresh={api.refresh} onAddPoolItems={vi.fn()} onUpdatePoolItem={vi.fn()} onRemovePoolItem={vi.fn()}
      onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onExportBundle={vi.fn()} exportingBundle={false}
      onCopySummaryJson={vi.fn()} onCopyAgentPrompt={copy} onOpenMcp={vi.fn()} onOpenStep={vi.fn()} onSwitchToManual={vi.fn()} />;
    if (studio || mode === 'studio') return <ScenarioStudioView scenario={api.scenario} run={api.run} api={api} toast={props.toast}
      poolItems={[]} onAddPoolItems={vi.fn()} onRemovePoolItem={vi.fn()} onOpenDesignProject={vi.fn()}
      onOpenMotionProject={vi.fn()} onCopyAgentPrompt={copy} onExportBundle={vi.fn()} exportingBundle={false} onOpenMcp={vi.fn()} />;
    return <BriefStep {...props} toast={{ showToast: stepToast }} run={api.run} api={api} renderExportMenu={() => null} />;
  }
  const mounted = await mountStep(<Editor runId={a} />);
  const field = () => mounted.container.querySelector<HTMLInputElement>(studio ? '.om-studio-fields input' : '#brief-black-friday-productName')!;
  const stored = async () => (await runs.get(a)).run;
  const button = (label: string) => [...mounted.container.querySelectorAll('button')].find(button => button.textContent?.includes(label))!;
  const click = (label: string) => act(async () => button(label).click());
  return {
    button, runs, host, network, calls, click, field, stored, onToast, stepToast, assets, dispatches, copy, unmount: mounted.unmount,
    container: mounted.container,
    api: () => api,
    mode: (mode: 'studio' | 'agent') => mounted.rerender(<Editor runId={a} mode={mode} />),
    visible: () => api.run?.brief.productName,
    busy: (intent: string) => api.busy.has(intent),
    async reopen() {
      await mounted.rerender(<Editor runId={b} />);
      await mounted.rerender(<Editor runId={a} />);
    },
    type: (text: string) => act(async () => { field().focus(); setFieldValue(field(), text); }),
    blur: () => act(async () => field().blur()),
    version: () => click('Save version'),
    async remoteScript() {
      await runs.addIteration({ runId: a, expectedRevision: (await stored()).revision, requestId: 'script',
        stepId: 'brief', iteration: { source: 'manual', outputs: [{ type: 'script', text: 'Remote script' }] } });
    },
    advance: (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); }),
    change: async (brief: Record<string, string>) => runs.updateBrief({
      runId: a, expectedRevision: (await stored()).revision, brief, requestId: 'remote',
    }),
    refresh: () => act(async () => api.refresh()),
    generate: (prompt = 'Tote', intent = 'generate') => api.mutate(intent, 'generate', {
      stepId: 'product-images', modality: 'image', model: 'fixture', prompt,
    }),
    job: () => api.run?.steps['product-images'].iterations[0]?.job?.state,
    remoteSync: (next: string) => { state = next; return runs.sync({ runId: a }, host); },
    sync: (next: string) => { state = next; return act(async () => api.refresh()); },
  };
}

it.each([1, 70, 501, 0])('stores a %i-character edit across generation updates', async length => {
  const page = await editor();
  try {
    await act(async () => { await page.generate(); });
    expect(page.job()).toBe('queued');
    const text = 'x'.repeat(length);
    await page.type(text);
    await page.sync('running');
    expect(page.job()).toBe('running');
    await page.sync('completed');
    expect(page.job()).toBe('completed');
    if (length === 70 || !length) {
      await page.version();
      expect((await page.stored()).steps.brief.iterations).toHaveLength(1);
    } else {
      await page.blur();
    }
    expect((await page.stored()).brief.productName).toBe(text);
    await page.reopen();
    expect((await page.stored()).brief.productName).toBe(text);
    expect(page.field().value).toBe(text);
    expect(page.onToast).not.toHaveBeenCalled();
  } finally { await page.unmount(); }
});

it.each([true, false])('saves a replacement typed after returning to a pending save (studio %s)', async studio => {
  const page = await editor(studio);
  try {
    page.network.delay = 'update_brief';
    await page.type('0123456789');
    await page.advance(850);
    expect(page.calls.at(-1)).toBe('update_brief');
    await page.reopen();
    expect(page.field().value).toBe('0123456789');
    expect(page.busy('brief-autosave')).toBe(true);
    await page.type('abcdefghijk');
    page.network.release.resolve();
    await page.advance(850);
    expect(page.busy('brief-autosave')).toBe(false);
    expect(page.visible()).toBe('abcdefghijk');
    await page.reopen();
    expect((await page.stored()).brief.productName).toBe('abcdefghijk');
    expect(page.field().value).toBe('abcdefghijk');
    expect(page.onToast).not.toHaveBeenCalled();
  } finally { await page.unmount(); }
});

it('shows the iteration and keeps polling after returning to a pending generation', async () => {
  const page = await editor();
  try {
    page.network.delay = 'generate';
    let pending!: Promise<unknown>;
    await act(async () => { pending = page.generate(); });
    await page.reopen();
    expect(page.busy('generate')).toBe(true);
    await act(async () => { page.network.release.resolve(); await pending; });
    expect(page.job()).toBe('queued');
    await page.advance(2500);
    expect(page.calls.at(-1)).toBe('sync');
  } finally { await page.unmount(); }
});

it('replays an accepted generation after a lost response and run switch', async () => {
  const page = await editor();
  try {
    page.network.lose = true;
    await act(async () => { await expect(page.generate()).rejects.toThrow('Response lost'); });
    await page.reopen();
    await act(async () => { await page.generate(); });
    expect(page.assets).toHaveBeenCalledTimes(1);
    expect((await page.stored()).steps['product-images'].iterations).toHaveLength(1);
  } finally { await page.unmount(); }
});

it.each(['unknown', 'queued', 'completed'])('recovers a lost generation once when the result is %s', async outcome => {
  const page = await editor();
  try {
    if (outcome === 'completed') page.assets.mockResolvedValueOnce({ job: { id: 'job', state: 'completed' } });
    page.network.lose = true;
    await act(async () => { await expect(page.generate()).rejects.toThrow('Response lost'); });
    if (outcome !== 'unknown') await page.refresh();
    await act(async () => { await page.generate(); });
    expect(page.calls.filter(call => call === 'generate')).toHaveLength(outcome === 'unknown' ? 2 : 1);
    expect(page.assets).toHaveBeenCalledTimes(1);
    expect((await page.stored()).steps['product-images'].iterations).toHaveLength(1);
  } finally { await page.unmount(); }
});

it('uses a fresh request after the gateway definitively rejects generation', async () => {
  const page = await editor();
  try {
    page.assets.mockRejectedValueOnce(new ScenarioError('PROVIDER_UNAVAILABLE', 'No provider'));
    await act(async () => { await expect(page.generate()).rejects.toMatchObject({ applied: false }); });
    await page.change({ productName: 'New' });
    await page.refresh();
    await act(async () => { await page.generate(); });
    expect(page.assets.mock.calls[1][0].requestId).not.toBe(page.assets.mock.calls[0][0].requestId);
  } finally { await page.unmount(); }
});

it('keeps the request when a response cannot confirm its job', async () => {
  const page = await editor();
  try {
    page.network.lose = 'incomplete';
    await act(async () => { await expect(page.generate()).rejects.toThrow('Incomplete workflow response'); });
    await page.reopen();
    await act(async () => { await expect(page.generate()).resolves.toMatchObject({ job: { id: 'job-1' } }); });
    expect(page.dispatches).toHaveLength(1);
  } finally { await page.unmount(); }
});

it('shares an in-flight generation across a run switch', async () => {
  const page = await editor();
  try {
    page.network.delay = 'generate';
    let first!: Promise<unknown>;
    await act(async () => { first = page.generate(); });
    await page.reopen();
    let second!: Promise<unknown>;
    await act(async () => { second = page.generate(); });
    await act(async () => {
      page.network.release.resolve();
      expect(await second).toEqual(await first);
    });
    expect(page.calls.filter(call => call === 'generate')).toHaveLength(1);
    expect(page.dispatches).toHaveLength(1);
  } finally { await page.unmount(); }
});

it('recovers a completed job once after a later version takes its place', async () => {
  const page = await editor();
  try {
    page.network.lose = true;
    await act(async () => { await expect(page.generate()).rejects.toThrow('Response lost'); });
    await page.refresh();
    await page.sync('completed');
    const run = await page.stored();
    await page.runs.addIteration({ runId: run.id, expectedRevision: run.revision, requestId: 'remote',
      stepId: 'product-images', iteration: { source: 'manual', outputs: [] } });
    await page.refresh();
    await act(async () => {
      const recovered = await page.generate();
      expect(page.dispatches).toHaveLength(1);
      expect(recovered).toMatchObject({ job: { id: 'job-1', state: 'completed' } });
      await page.generate();
      expect(page.dispatches).toHaveLength(2);
      expect(page.dispatches[1]).not.toBe(page.dispatches[0]);
    });
  } finally { await page.unmount(); }
});

it.each([false, true])('recovers the second of two jobs completed together (503 and pending poll %s)', async pending => {
  const page = await editor();
  try {
    await act(async () => { await page.generate(); });
    page.network.lose = pending ? 503 : true;
    await act(async () => { await expect(page.generate()).rejects.toThrow(pending ? /503/ : /Response lost/); });
    if (pending) await page.advance(2500);
    await page.sync('completed');
    expect(page.api().pendingJobs).toBe(0);
    await act(async () => {
      const recovered = await page.generate();
      expect(page.dispatches).toHaveLength(2);
      expect(recovered).toMatchObject({ job: { id: 'job-2', state: 'completed' } });
    });
  } finally { await page.unmount(); }
});

it('keeps identical lost jobs from separate retry actions distinct across runs and prompt edits', async () => {
  const page = await editor();
  try {
    for (const intent of ['retry:first', 'retry:second']) {
      page.network.lose = true;
      await act(async () => { await expect(page.generate('Tote', intent)).rejects.toThrow('Response lost'); });
      await page.refresh();
    }
    await page.sync('completed');
    await page.reopen();
    await act(async () => {
      await expect(page.generate('Bag', 'retry:first')).resolves.toMatchObject({ job: { id: 'job-3' } });
      await expect(page.generate('Tote', 'retry:second')).resolves.toMatchObject({ job: { id: 'job-2' } });
      await expect(page.generate('Tote', 'retry:first')).resolves.toMatchObject({ job: { id: 'job-1' } });
    });
    expect(page.dispatches).toHaveLength(3);
  } finally { await page.unmount(); }
});

it.each([
  ['failed', 'Generation failed'],
  ['cancelled', 'Generation cancelled'],
  ['completed', 'Completed'],
])('shows the %s job on quick generation recovery and starts fresh next time', async (state, message) => {
  const page = await editor();
  try {
    await page.click('Generate media');
    const prompt = page.container.querySelector<HTMLTextAreaElement>('#quick-gen-prompt-brief')!;
    await act(async () => setFieldValue(prompt, 'Tote'));
    const generate = () => act(async () => {
      [...page.container.querySelectorAll<HTMLButtonElement>('[data-quick-gen] button')]
        .find(button => button.textContent?.trim() === 'Generate')!.click();
    });
    page.network.lose = true;
    await generate();
    if (state === 'completed') await page.remoteSync(state);
    else {
      await page.refresh();
      await page.sync(state);
    }
    page.stepToast.mockClear();
    await generate();
    expect(page.dispatches).toHaveLength(1);
    expect(page.stepToast).toHaveBeenCalledExactlyOnceWith(message, state === 'failed' ? 'error' : 'info', 'feedback');
    await generate();
    expect(page.dispatches).toHaveLength(2);
  } finally { await page.unmount(); }
});

it('shares a pending script save when the step is reopened with identical text', async () => {
  const page = await editor(false, 'ai-influencer');
  try {
    await page.click('Write or generate script');
    await act(async () => setFieldValue(page.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Episode script"]')!, 'Script'));
    page.network.holdResponse = true;
    await page.click('Save script version');
    await page.reopen();
    await page.click('Save script version');
    await act(async () => page.network.release.resolve());
    expect((await page.stored()).steps.brief.iterations).toHaveLength(1);
    expect(page.calls.filter(command => command === 'add_iteration')).toHaveLength(1);
    expect(page.busy('brief-script-save')).toBe(false);
  } finally { await page.unmount(); }
});

it.each([0, 1, 4000])('writes the same %i-character value again after losing a response and saving another value', async length => {
  const page = await editor(true);
  try {
    const text = 'A'.repeat(length);
    page.network.lose = true;
    await page.type(text);
    await page.advance(850);
    expect((await page.stored()).brief.productName).toBe(text);
    await page.refresh();
    await page.type('B');
    await page.advance(850);
    expect((await page.stored()).brief.productName).toBe('B');
    await page.type(text);
    await page.advance(850);
    expect((await page.stored()).brief.productName).toBe(text);
  } finally { await page.unmount(); }
});

it('retries once after another field changes on the server', async () => {
  const page = await editor();
  try {
    await page.type('Local');
    await page.change({ promoCode: 'OTHER' });
    await page.blur();
    expect(page.calls).toEqual(['get', 'update_brief', 'get', 'update_brief']);
    expect((await page.stored()).brief).toMatchObject({ productName: 'Local', promoCode: 'OTHER' });
    expect(page.onToast).not.toHaveBeenCalled();
  } finally { await page.unmount(); }
});

it.each(['refresh', 'server'])('keeps a competing edit until explicitly saved after a %s conflict', async source => {
  const page = await editor();
  try {
    await page.type('Local');
    await page.change({ productName: 'Remote' });
    if (source === 'refresh') await page.refresh();
    await page.blur();
    expect(page.onToast).toHaveBeenCalledExactlyOnceWith('This workflow changed elsewhere. Showing the latest version.', 'error', 'feedback');
    await page.reopen();
    await page.advance(850);
    expect((await page.stored()).brief.productName).toBe('Remote');
    expect(page.field().value).toBe('Local');
    if (source === 'server') {
      await page.version();
      expect((await page.stored()).brief.productName).toBe('Local');
    } else {
      await page.type('Local again');
      await page.advance(850);
      expect((await page.stored()).brief.productName).toBe('Local again');
    }
  } finally { await page.unmount(); }
});

for (const studio of [false, true]) {
  it.each([
    { length: 0, timing: 'after loss' },
    { length: 1, timing: 'pending' },
    { length: 70, timing: 'generation' },
    { length: 4000, timing: 'lost body' },
  ])(`persists a $length-character replacement in ${studio ? 'Studio' : 'BriefStep'} ($timing)`, async ({ length, timing }) => {
    const page = await editor(studio);
    try {
      if (timing === 'generation') await act(async () => { await page.generate(); });
      page.network.lose = timing === 'lost body' ? 'body' : true;
      page.network.holdResponse = timing === 'pending';
      await page.type('First');
      await page.advance(850);
      expect((await page.stored()).brief.productName).toBe('First');
      const replacement = 'x'.repeat(length);
      await page.type(replacement);
      if (timing === 'generation') await page.sync('completed');
      if (timing === 'pending') {
        await page.refresh();
        await page.advance(850);
        await act(async () => page.network.release.resolve());
      }
      await page.advance(850);
      expect((await page.stored()).brief.productName).toBe(replacement);
      await page.blur();
      await page.reopen();
      expect(page.field().value).toBe(replacement);
      expect(page.onToast).not.toHaveBeenCalled();
    } finally { await page.unmount(); }
  });
}

it('uses a confirmed autosave as the base if someone else restores the original text', async () => {
  const page = await editor();
  try {
    page.network.lose = true;
    await page.type('First');
    await page.advance(850);
    await page.type('Second');
    await page.refresh();
    await page.change({ productName: 'Original' });
    await page.refresh();
    await page.advance(850);
    expect((await page.stored()).brief.productName).toBe('Original');
    expect(page.field().value).toBe('Second');
    expect(page.onToast).toHaveBeenCalledTimes(1);
  } finally { await page.unmount(); }
});

it.each(['Second', 'Original'])('recognizes the first unanswered save even after submitting %s', async replacement => {
  const page = await editor();
  try {
    for (const value of ['First', replacement]) {
      page.network.lose = true;
      await page.type(value);
      await page.advance(850);
    }
    expect((await page.stored()).brief.productName).toBe('First');
    await page.type('Third');
    await page.advance(850);
    expect((await page.stored()).brief.productName).toBe('Third');
    expect(page.onToast).not.toHaveBeenCalled();
  } finally { await page.unmount(); }
});

it('uses the last confirmed base across consecutive unanswered edits', async () => {
  const page = await editor();
  try {
    page.network.lose = true;
    await page.type('First');
    await page.advance(850);
    await page.refresh();
    page.network.lose = 'before';
    await page.type('Second');
    await page.advance(850);
    expect((await page.stored()).brief.productName).toBe('First');
    await page.change({ promoCode: 'OTHER' });
    await page.blur();
    expect((await page.stored()).brief).toMatchObject({ productName: 'Second', promoCode: 'OTHER' });
    expect(page.onToast).not.toHaveBeenCalled();
  } finally { await page.unmount(); }
});

it('tracks unanswered autosaves per field and protects a competing edit', async () => {
  const page = await editor();
  try {
    await page.click('All fields');
    const fill = (values: Record<string, string>) => act(async () => {
      for (const [key, value] of Object.entries(values)) {
        setFieldValue(page.container.querySelector<HTMLInputElement>(`#brief-black-friday-${key}`)!, value);
      }
    });
    page.network.lose = true;
    await fill({ productName: 'First', promoCode: 'OLD', salePrice: '19' });
    await page.advance(850);
    await fill({ productName: 'Second', promoCode: 'SALE', salePrice: '15' });
    await page.refresh();
    page.network.lose = true;
    await page.advance(850);
    expect((await page.stored()).brief.productName).toBe('Second');
    const latest = { productName: 'Third', promoCode: 'NEW', salePrice: '' };
    await fill(latest);
    await page.advance(850);
    expect((await page.stored()).brief).toMatchObject(latest);
    await fill({ productName: 'Fourth' });
    await page.change({ productName: 'First' });
    await page.advance(850);
    expect((await page.stored()).brief.productName).toBe('First');
    expect(page.onToast).toHaveBeenCalledTimes(1);
  } finally { await page.unmount(); }
});

it.each(['Restore', 'Copy', 'Retry'])('%s handles an existing brief conflict', async action => {
  const page = await editor();
  try {
    if (action === 'Restore') await page.version();
    await page.type('Local');
    await page.change({ productName: 'Remote' });
    await page.blur();
    expect(page.onToast).toHaveBeenCalledTimes(1);
    if (action === 'Copy') {
      await page.mode('agent');
      await act(async () => page.container.querySelector<HTMLButtonElement>('.om-agent-copy-primary')!.click());
      expect((await page.stored()).brief.productName).toBe('Remote');
      expect(page.copy).not.toHaveBeenCalled();
    } else {
      if (action === 'Restore') await page.click('Restore');
      await page.mode('studio');
      if (action === 'Retry') await page.click('Retry');
      expect((await page.stored()).brief.productName).toBe(action === 'Restore' ? 'Original' : 'Local');
      expect(page.container.querySelector('[data-brief-save="error"]')).toBeNull();
    }
  } finally { await page.unmount(); }
});

it('keeps the handoff poll running across identical job snapshots', async () => {
  const page = await editor(true);
  try {
    await act(async () => { await page.generate(); });
    await page.click('make with Agent');
    expect(page.copy).toHaveBeenCalledTimes(1);
    const initial = page.api();
    for (const ms of [2500, 2500, 2500, 500]) await page.advance(ms);
    expect(page.calls.filter(command => command === 'sync')).toHaveLength(4);
    expect(page.api().run).toBe(initial.run);
    expect(page.api().busy).toBe(initial.busy);
  } finally { await page.unmount(); }
});

it.each(['script', 'brief'])('supersedes a lost %s version only after another save', async kind => {
  const script = kind === 'script';
  const page = await editor(false, script ? 'ai-influencer' : 'black-friday');
  try {
    if (script) await page.click('Write or generate script');
    const type = (value: string) => script ? act(async () => {
      setFieldValue(page.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Episode script"]')!, value);
    }) : page.type(value);
    const save = () => page.click(script ? 'Save script version' : 'Save version');
    await type('A');
    await page.advance(850);
    page.network.lose = true;
    await save();
    await page.refresh();
    expect((await page.stored()).steps.brief.iterations).toHaveLength(1);
    await type('B');
    await save();
    await type('A');
    await save();
    await page.reopen();
    const run = await page.stored();
    const { iterations, activeIterationId } = run.steps.brief;
    expect(iterations).toHaveLength(3);
    expect(activeIterationId).toBe(iterations[2].id);
    expect(iterations[2].outputs[0]).toMatchObject(script ? { text: 'A' } : { values: { productName: 'A' } });
    if (script) expect(findUpstreamScript(run)).toBe('A');
  } finally { await page.unmount(); }
});

for (const length of [1, 70, 4000]) {
  it.each(['outline', 'manual', 'promotion'])(`keeps the last ${length}-character script active after %s`, async action => {
    const page = await editor(false, 'ai-influencer');
    try {
      await page.click('Write or generate script');
      const script = 'A'.repeat(length);
      const manual = async () => {
        await act(async () => setFieldValue(page.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Episode script"]')!, script));
        await page.click('Save script version');
      };
      const outline = () => page.click('Generate script outline');
      const save = action === 'manual' ? outline : manual;
      if (action === 'promotion') await outline();
      page.network.lose = true;
      await save();
      await page.refresh();
      const first = await page.stored();
      const expected = findUpstreamScript(first);
      if (action !== 'manual') expect(expected).toBe(script);
      if (action === 'promotion') {
        await page.runs.promote({ runId: first.id, stepId: 'brief', iterationId: first.steps.brief.iterations[0].id,
          expectedRevision: first.revision, requestId: 'remote' });
        await page.refresh();
      } else if (action === 'manual') await manual();
      else await outline();
      expect(findUpstreamScript(await page.stored())).not.toBe(expected);
      await save();
      await page.reopen();
      const run = await page.stored();
      const { iterations, activeIterationId } = run.steps.brief;
      expect(iterations).toHaveLength(3);
      expect(activeIterationId).toBe(iterations[2].id);
      expect(findUpstreamScript(run)).toBe(expected);
    } finally { await page.unmount(); }
  });
}

it('does not confirm an overtaken save when its response arrives late', async () => {
  const page = await editor();
  try {
    page.network.holdResponse = true;
    let pending!: Promise<unknown>;
    await act(async () => {
      pending = page.api().mutate('save', 'add_iteration', { stepId: 'brief', iteration: { source: 'manual', outputs: [] } });
    });
    const first = await page.stored();
    await page.runs.addIteration({ runId: first.id, expectedRevision: first.revision, requestId: 'remote', stepId: 'brief',
      iteration: { source: 'manual', outputs: [] } });
    await page.refresh();
    await act(async () => {
      page.network.release.resolve();
      await expect(pending).rejects.toMatchObject({ code: 'SCENARIO_CONFLICT' });
    });
  } finally { await page.unmount(); }
});

it.each(['retry', 'refresh', 'reopen', 'rename', 'pin', 'unchanged'])('recovers a lost brief version without rewriting the brief (%s)', async timing => {
  const page = await editor();
  try {
    await page.type('Local');
    await page.advance(850);
    page.network.lose = true;
    await page.version();
    expect((await page.stored()).steps.brief.iterations).toHaveLength(1);
    if (timing !== 'unchanged') {
      await page.remoteScript();
      await page.change({ promoCode: '更新 🚀' });
    }
    if (['refresh', 'rename', 'pin'].includes(timing)) await page.refresh();
    if (timing === 'rename' || timing === 'pin') {
      await act(async () => {
        const poolItemId = page.api().run!.pool[0].id;
        if (timing === 'rename') await page.api().mutate('rename-run', 'update_run', { changes: { title: 'New' } });
        else await page.api().mutate(`update-pool:${poolItemId}`, 'update_pool', { poolItemId, changes: { pinned: true } });
      });
    }
    if (timing === 'reopen') await page.reopen();
    const before = await page.stored();
    page.calls.length = 0;
    await page.version();
    await page.reopen();
    expect((await page.stored()).brief).toEqual(before.brief);
    expect(page.api().run?.brief).toEqual(before.brief);
    expect((await page.stored()).revision).toBe(before.revision);
    expect(page.calls).not.toContain('add_iteration');
    expect(page.stepToast).toHaveBeenCalledWith('Version saved', 'info', 'feedback');
    expect(page.onToast).not.toHaveBeenCalled();
  } finally { await page.unmount(); }
});

it.each([
  { local: '', remote: 'Replacement', reopen: false },
  { local: '  café 世界 ', remote: '  café 世界', reopen: true },
  { local: '文'.repeat(3000), remote: 'Other notes', reopen: false },
])('keeps the newer brief on a committed version retry (case %#)', async ({ local, remote, reopen }) => {
  const page = await editor(false, 'ai-influencer');
  try {
    const notes = () => page.container.querySelector<HTMLTextAreaElement>('#brief-ai-influencer-scriptOutline')!;
    await page.change({ scriptOutline: 'Original' });
    await page.refresh();
    await page.click('All fields');
    await act(async () => setFieldValue(notes(), local));
    await page.advance(850);
    page.network.lose = true;
    await page.version();
    expect((await page.stored()).brief.scriptOutline).toBe(local);
    await page.remoteScript();
    const run = await page.stored();
    await page.runs.updateBrief({ runId: run.id, expectedRevision: run.revision, requestId: 'other',
      brief: { scriptOutline: remote, personaName: 'Other editor' } });
    if (reopen) {
      await page.reopen();
      await page.click('All fields');
    }
    await page.version();
    expect((await page.stored()).brief.scriptOutline).toBe(remote);
    expect((await page.stored()).revision).toBe(run.revision + 1);
    expect(notes().value).toBe(remote);
    expect(page.onToast).not.toHaveBeenCalled();
    expect(page.stepToast).toHaveBeenCalledWith('Version saved', 'info', 'feedback');
    await page.reopen();
    expect((await page.stored()).brief.scriptOutline).toBe(remote);
    expect(page.calls.filter(call => call === 'add_iteration')).toHaveLength(1);
  } finally { await page.unmount(); }
});

it.each([false, true])('skips an already committed autosave on retry (Studio %s)', async studio => {
  const page = await editor(studio);
  try {
    page.network.lose = true;
    await page.type('Local');
    await page.advance(850);
    await page.change({ promoCode: 'Other' });
    await page.refresh();
    const before = await page.stored();
    if (studio) await page.click('Retry');
    else await page.blur();
    expect((await page.stored()).revision).toBe(before.revision);
    expect(page.calls.filter(command => command === 'update_brief')).toHaveLength(1);
    expect(page.onToast).not.toHaveBeenCalled();
  } finally { await page.unmount(); }
});

it('does not force a lost autosave over a conflict discovered while reopening', async () => {
  const page = await editor();
  try {
    page.network.lose = true;
    await page.type('Local');
    await page.advance(850);
    await page.change({ productName: 'Other' });
    await page.reopen();
    await page.version();
    expect((await page.stored()).brief.productName).toBe('Other');
    expect(page.field().value).toBe('Local');
    expect(page.onToast).toHaveBeenCalledWith('This workflow changed elsewhere. Showing the latest version.', 'error', 'feedback');
  } finally { await page.unmount(); }
});

it('snapshots the refreshed brief when Save version flushes a pending edit', async () => {
  const page = await editor();
  try {
    await page.type('Local');
    await page.change({ promoCode: 'Other' });
    await page.version();
    await page.reopen();
    expect(page.api().run?.brief).toMatchObject({ productName: 'Local', promoCode: 'Other' });
  } finally { await page.unmount(); }
});

it.each(['', 'x', '世界 🚀', 'x'.repeat(120)])('keeps a restored brief and a promoted script after a lost version save (case %#)', async text => {
  for (const committed of [true, false]) {
    const page = await editor();
    try {
      await page.type(text);
      await page.advance(850);
      page.network.lose = committed ? true : 'before';
      await page.version();
      await page.remoteScript();
      await page.change({ productName: 'Original', promoCode: 'Other' });
      const before = await page.stored();
      page.calls.length = 0;
      await page.version();
      expect(page.onToast).toHaveBeenCalledTimes(committed ? 0 : 1);
      await page.reopen();
      expect(await page.stored()).toEqual(before);
      expect(page.calls.filter(call => call !== 'get')).toEqual([]);
      if (committed) {
        expect(page.field().value).toBe('Original');
        continue;
      }
      // The conflict was shown, so a second click is a deliberate choice.
      expect(page.field().value).toBe(text);
      await page.version();
      const latest = await page.stored();
      expect(latest.revision).toBe(before.revision + 1);
      expect(latest.brief).toMatchObject({ productName: text, promoCode: 'Other' });
    } finally { await page.unmount(); }
  }
});

it('conflicts without a new revision when another editor restores notes and promotes a different script', async () => {
  const page = await editor(false, 'ai-influencer');
  try {
    const run = await page.stored();
    const first = await page.runs.addIteration({ runId: run.id, expectedRevision: run.revision, requestId: 'first-script',
      stepId: 'brief', iteration: { source: 'manual', outputs: [{ type: 'script', text: 'Earlier script' }] } });
    await page.remoteScript();
    await page.change({ scriptOutline: 'Original' });
    await page.refresh();
    await page.click('All fields');
    await act(async () => setFieldValue(page.container.querySelector<HTMLTextAreaElement>('#brief-ai-influencer-scriptOutline')!, 'Local'));
    await page.advance(850);
    page.network.lose = 'before';
    await page.version();
    const saved = await page.stored();
    expect(saved.brief.scriptOutline).toBe('Local');
    await page.runs.updateBrief({ runId: run.id, expectedRevision: saved.revision, requestId: 'restore', brief: { scriptOutline: 'Original' } });
    await page.runs.promote({ runId: run.id, expectedRevision: saved.revision + 1, requestId: 'promote',
      stepId: 'brief', iterationId: first.iteration.id });
    const before = await page.stored();
    await page.version();
    expect(page.onToast).toHaveBeenCalledExactlyOnceWith('This workflow changed elsewhere. Showing the latest version.', 'error', 'feedback');
    expect(await page.stored()).toEqual(before);
    expect(findUpstreamScript(before)).toBe('Earlier script');
  } finally { await page.unmount(); }
});

it('does not revive a version retry after newer input saved during its read', async () => {
  const page = await editor();
  try {
    await page.type('First');
    await page.blur();
    page.network.lose = 'before';
    await page.version();
    page.network.delay = 'get';
    await page.version();
    expect(page.busy('brief-revision')).toBe(true);
    await page.type('Replacement');
    await page.advance(850);
    expect((await page.stored()).brief.productName).toBe('Replacement');
    await act(async () => page.network.release.resolve());
    expect(page.field().value).toBe('Replacement');
    await page.version();
    await page.reopen();
    expect((await page.stored()).brief.productName).toBe('Replacement');
  } finally { await page.unmount(); }
});

it('reports a competing field when a lost version never committed', async () => {
  const page = await editor();
  try {
    await page.type('Local');
    await page.blur();
    page.network.lose = 'before';
    await page.version();
    await page.change({ productName: 'Other' });
    await page.version();
    await page.reopen();
    expect(page.onToast).toHaveBeenCalledTimes(1);
    expect(page.field().value).toBe('Local');
    expect((await page.stored()).brief.productName).toBe('Other');
    expect(page.calls.filter(call => call === 'add_iteration')).toHaveLength(1);
  } finally { await page.unmount(); }
});

it.each(['', 'x', '世界 🚀', 'x'.repeat(120)])('waits for the blur save before confirming Restore (case %#)', async text => {
  const page = await editor();
  try {
    await page.version();
    const before = await page.stored();
    page.network.delay = 'update_brief';
    await page.type(text);
    await page.blur();
    expect(page.busy('brief-autosave')).toBe(true);
    await page.click('Restore');
    expect(page.stepToast).not.toHaveBeenCalledWith('Brief restored', 'info', 'feedback');
    await act(async () => page.network.release.resolve());
    expect(page.stepToast).toHaveBeenCalledWith('Brief restored', 'info', 'feedback');
    await page.reopen();
    const latest = await page.stored();
    expect(latest.brief).toEqual(before.brief);
    expect(page.field().value).toBe('Original');
    expect(latest.revision).toBe(before.revision + 2);
    expect(page.calls.filter(call => call === 'update_brief')).toHaveLength(2);
  } finally { await page.unmount(); }
});

it.each(['success', 'failure', 'conflict'])('disables the brief until Restore settles and returns focus on %s', async outcome => {
  const page = await editor();
  try {
    await page.version();
    page.network.delay = 'update_brief';
    await page.type('Changed');
    await page.blur();
    const restore = page.button('Restore');
    await act(async () => { restore.focus(); restore.click(); });
    for (const control of [page.field(), page.button('Save version'), page.button('All fields'), restore]) {
      expect(control.disabled || !!control.closest('fieldset[disabled]')).toBe(true);
    }
    expect(restore.getAttribute('aria-busy')).toBe('true');
    await act(async () => restore.blur());
    if (outcome === 'failure') page.network.lose = 'before';
    if (outcome === 'conflict') await page.change({ productName: 'Remote' });
    await act(async () => page.network.release.resolve());
    expect(document.activeElement).toBe(restore);
    expect(restore.disabled).toBe(false);
    expect(page.field().closest('fieldset[disabled]')).toBeNull();
    await page.type('After');
    await page.blur();
    expect((await page.stored()).brief.productName).toBe('After');
  } finally { await page.unmount(); }
});

for (const delay of ['blur', 'Restore']) {
  it.each(['', 'x', '世界 🚀', 'x'.repeat(120)])(`keeps input delivered during a delayed ${delay} (case %#)`, async text => {
    const page = await editor();
    try {
      await page.version();
      await page.type('Changed');
      if (delay === 'blur') page.network.delay = 'update_brief';
      await page.blur();
      page.network.delay = 'update_brief';
      await page.click('Restore');
      // Deliver an already queued change even though the field is now disabled.
      await act(async () => setFieldValue(page.field(), text));
      if (delay === 'blur') await page.advance(850);
      await act(async () => page.network.release.resolve());
      await page.advance(850);
      expect((await page.stored()).brief.productName).toBe(text);
      await page.reopen();
      expect(page.field().value).toBe(text);
      expect(page.stepToast).not.toHaveBeenCalledWith('Brief restored', 'info', 'feedback');
      expect(page.onToast).not.toHaveBeenCalled();
    } finally { await page.unmount(); }
  });
}

it('keeps a queued promo code while Restore waits for another field', async () => {
  const page = await editor();
  try {
    await page.version();
    await page.click('All fields');
    page.network.delay = 'update_brief';
    await page.type('Changed');
    await page.blur();
    await page.click('Restore');
    const promo = page.container.querySelector<HTMLInputElement>('#brief-black-friday-promoCode')!;
    await act(async () => setFieldValue(promo, 'NEW'));
    await act(async () => page.network.release.resolve());
    await page.advance(850);
    await page.reopen();
    expect((await page.stored()).brief.promoCode).toBe('NEW');
    expect(page.stepToast).not.toHaveBeenCalledWith('Brief restored', 'info', 'feedback');
  } finally { await page.unmount(); }
});

it.each([true, false])('reports a change during the blur save before restoring (refreshed %s)', async refresh => {
  const page = await editor();
  try {
    await page.version();
    page.network.delay = 'update_brief';
    await page.type('Changed');
    await page.blur();
    await page.click('Restore');
    await page.change({ promoCode: 'REMOTE' });
    if (refresh) await page.refresh();
    await act(async () => page.network.release.resolve());
    await page.reopen();
    expect((await page.stored()).brief.promoCode).toBe('REMOTE');
    expect(page.onToast).toHaveBeenCalledExactlyOnceWith('This workflow changed elsewhere. Showing the latest version.', 'error', 'feedback');
    expect(page.stepToast).not.toHaveBeenCalledWith('Brief restored', 'info', 'feedback');
    await page.click('Restore');
    expect((await page.stored()).brief.promoCode).toBe('');
  } finally { await page.unmount(); }
});

it('does not copy a stale brief after switching to Agent while Restore is pending', async () => {
  const page = await editor();
  try {
    await page.version();
    await page.type('Changed');
    await page.blur();
    page.network.delay = 'update_brief';
    await page.click('Restore');
    await page.mode('agent');
    const copy = () => act(async () => page.container.querySelector<HTMLButtonElement>('.om-agent-copy-primary')!.click());
    await copy();
    expect(page.copy).not.toHaveBeenCalled();
    await act(async () => page.network.release.resolve());
    await copy();
    expect(page.copy).toHaveBeenCalledTimes(1);
  } finally { await page.unmount(); }
});

it.each(['first', 'second'])('does not send a waiting Restore after switching workspace to user %s', async userId => {
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'one' });
  const page = await editor();
  try {
    await page.version();
    page.network.holdResponse = true;
    await page.type('Private');
    await page.blur();
    await page.click('Restore');
    await act(async () => { setPrivateSwrIdentity({ userId, workspaceId: 'two' }); });
    await act(async () => page.network.release.resolve());
    expect(page.calls.filter(call => call === 'update_brief')).toHaveLength(1);
    expect(page.stepToast).not.toHaveBeenCalledWith('Brief restored', 'info', 'feedback');
  } finally {
    await page.unmount();
    setPrivateSwrIdentity(null);
  }
});

it('keeps the refreshed brief when a Restore response arrives late', async () => {
  const page = await editor();
  try {
    await page.version();
    await page.type('Changed');
    await page.blur();
    page.network.holdResponse = true;
    await page.click('Restore');
    expect((await page.stored()).brief.productName).toBe('Original');
    await page.change({ productName: 'Remote' });
    await page.refresh();
    await act(async () => page.network.release.resolve());
    expect(page.field().value).toBe('Remote');
    expect(page.stepToast).not.toHaveBeenCalledWith('Brief restored', 'info', 'feedback');
    expect(page.onToast).toHaveBeenCalledTimes(1);
  } finally { await page.unmount(); }
});

it('retries the snapshot when the pending blur save loses its response', async () => {
  const page = await editor();
  try {
    await page.version();
    page.network.delay = 'update_brief';
    page.network.lose = true;
    await page.type('Changed');
    await page.blur();
    await page.click('Restore');
    await act(async () => page.network.release.resolve());
    expect((await page.stored()).brief.productName).toBe('Changed');
    expect(page.stepToast).not.toHaveBeenCalledWith('Brief restored', 'info', 'feedback');
    await page.click('Restore');
    expect(page.stepToast).toHaveBeenCalledWith('Brief restored', 'info', 'feedback');
    await page.reopen();
    expect((await page.stored()).brief.productName).toBe('Original');
    expect(page.field().value).toBe('Original');
  } finally { await page.unmount(); }
});

const briefTexts = ['', 'x', '世界 🚀', 'x'.repeat(4000)];

for (const studio of [false, true]) {
  it.each(briefTexts)(`protects a restoration after a missing autosave receipt in ${studio ? 'Studio' : 'BriefStep'} (case %#)`, async text => {
    const page = await editor(studio);
    try {
      page.network.failReceipt = true;
      await page.type(text);
      await page.advance(850);
      expect((await page.stored()).brief.productName).toBe(text);
      await page.change({ productName: 'Original', promoCode: 'OTHER' });
      if (studio) await page.refresh();
      const before = await page.stored();
      page.calls.length = 0;
      if (studio) await page.click('Retry');
      else await page.blur();
      expect(await page.stored()).toEqual(before);
      expect(page.calls).not.toContain('update_brief');
      expect(page.onToast).toHaveBeenCalledTimes(1);
      await page.reopen();
      expect(page.field().value).toBe(text);
      expect(await page.stored()).toEqual(before);
      if (studio) await page.click('Retry');
      else await page.version();
      await page.reopen();
      expect((await page.stored()).brief).toMatchObject({ productName: text, promoCode: 'OTHER' });
    } finally { await page.unmount(); }
  });
}

for (const mode of ['studio', 'agent'] as const) {
  const cases = briefTexts.flatMap(name => [true, false].map(visible => ({ name, visible })));
  it.each(cases)(`saves only the idea in ${mode} after an interrupted Restore (name visible $visible, case %#)`, async ({ name, visible }) => {
    const page = await editor();
    try {
      await page.version();
      await page.type('Changed');
      await page.blur();
      page.network.lose = 'before';
      await page.click('Restore');
      expect(page.stepToast).not.toHaveBeenCalledWith('Brief restored', 'info', 'feedback');
      await page.change({ productName: name });
      if (visible) await page.refresh();
      await page.mode(mode);
      const studio = mode === 'studio';
      const product = page.container.querySelector<HTMLInputElement>(studio ? '.om-studio-fields input' : '#agent-brief-black-friday-productName')!;
      expect(product.value).toBe(visible ? name : 'Changed');
      const idea = page.container.querySelector<HTMLTextAreaElement>(studio ? '[aria-label="Core idea"]' : '#agent-prompt-black-friday')!;
      await act(async () => setFieldValue(idea, 'New idea'));
      if (studio) page.network.lose = 'before';
      await page.advance(850);
      if (studio) await page.click('Retry');
      expect(product.value).toBe(name);
      await page.reopen();
      expect((await page.stored()).brief).toMatchObject({ productName: name, idea: 'New idea' });
      expect(page.field().value).toBe(name);
    } finally { await page.unmount(); }
  });
}

it('confirms a lost Restore from the saved snapshot without a second click', async () => {
  const page = await editor();
  try {
    await page.version();
    await page.type('Changed');
    await page.blur();
    page.network.lose = true;
    await page.click('Restore');
    expect(page.stepToast).toHaveBeenCalledWith('Brief restored', 'info', 'feedback');
    await page.reopen();
    expect(page.field().value).toBe('Original');
  } finally { await page.unmount(); }
});

it.each(['rename', 'job'])('links the original Motion project after a concurrent %s update', async update => {
  const page = await editor();
  try {
    if (update === 'job') await act(async () => {
      await page.api().mutate('generate', 'generate', {
        stepId: 'sales-film', modality: 'video', model: 'fixture', prompt: 'Film',
      });
    });
    const projects = new Map<unknown, string>();
    page.host.createMotionProject = async ({ requestId }) => {
      if (!projects.size) {
        if (update === 'job') {
          await page.remoteSync('completed');
          await page.api().refresh();
        } else {
          const run = await page.stored();
          await page.runs.updateRun({ runId: run.id, expectedRevision: run.revision,
            requestId: 'rename', changes: { title: 'Renamed' } });
        }
      }
      const projectId = projects.get(requestId) ?? crypto.randomUUID();
      projects.set(requestId, projectId);
      return { projectId };
    };
    const save = () => page.api().mutate('create-motion:sales-film', 'create_motion', {
      stepId: 'sales-film', projectType: 'natural_language', title: 'Film', requirements: 'Show the product',
    });
    await act(async () => { await expect(save()).rejects.toMatchObject({ code: 'SCENARIO_CONFLICT' }); });
    await act(async () => { await save(); });
    await page.reopen();
    expect(projects.size).toBe(1);
    expect((await page.stored()).steps['sales-film'].links.motionProjectId).toBe([...projects.values()][0]);
  } finally { await page.unmount(); }
});

it.each(['uncommitted', 'reverted', 'two unrelated changes'])('reconciles a lost autosave after a revision advance (%s)', async outcome => {
  const page = await editor();
  try {
    page.network.lose = outcome === 'reverted' ? true : 'before';
    await page.type('First');
    await page.advance(850);
    if (outcome === 'two unrelated changes') await page.remoteScript();
    await page.change({ promoCode: 'Other', ...(outcome === 'reverted' && { productName: 'Original' }) });
    if (outcome !== 'uncommitted') {
      await page.refresh();
      await page.type('Second');
    }
    await page.blur();
    const uncertain = outcome !== 'uncommitted';
    expect((await page.stored()).brief).toMatchObject({ productName: uncertain ? 'Original' : 'First', promoCode: 'Other' });
    expect(page.onToast).toHaveBeenCalledTimes(uncertain ? 1 : 0);
    if (uncertain) {
      expect(page.field().value).toBe('Second');
      await page.version();
      expect((await page.stored()).brief).toMatchObject({ productName: 'Second', promoCode: 'Other' });
    }
  } finally { await page.unmount(); }
});

it('checks a lost blur save before restoring the original brief', async () => {
  const page = await editor();
  try {
    await page.version();
    page.network.lose = true;
    await page.type('Changed');
    await page.blur();
    await page.click('Restore');
    await page.reopen();
    expect((await page.stored()).brief.productName).toBe('Original');
    expect(page.calls.filter(call => call === 'update_brief')).toHaveLength(2);
  } finally { await page.unmount(); }
});

it('leaves an uncommitted Restore out of edits to another field', async () => {
  const page = await editor();
  try {
    await page.version();
    await page.type('Changed');
    await page.blur();
    page.network.lose = 'before';
    await page.click('Restore');
    const before = await page.stored();
    await page.click('All fields');
    await act(async () => setFieldValue(page.container.querySelector<HTMLInputElement>('#brief-black-friday-promoCode')!, 'NEW'));
    await page.advance(850);
    await page.reopen();
    const latest = await page.stored();
    expect(latest.brief).toMatchObject({ productName: 'Changed', promoCode: 'NEW' });
    expect(page.field().value).toBe('Changed');
    expect(page.stepToast).toHaveBeenCalledWith('Could not restore brief.', 'error', 'feedback');
    expect(latest.revision).toBe(before.revision + 1);
  } finally { await page.unmount(); }
});

it.each([
  ['Retry', 'Original'], ['Retry', 'Other'], ['Restore', 'Local'], ['Restore', 'Other'],
])('allows a deliberate %s after reporting a lost write conflict with "%s"', async (action, remote) => {
  const restore = action === 'Restore';
  const page = await editor(!restore);
  try {
    if (restore) await page.version();
    await page.type('Local');
    if (restore) await page.blur();
    page.network.lose = true;
    if (restore) await page.click(action);
    else await page.advance(850);
    if (remote !== 'Other') await page.refresh();
    await page.change({ productName: remote, promoCode: 'Remote' });
    if (!restore && remote === 'Other') await page.refresh();
    const before = await page.stored();
    page.calls.length = 0;
    await page.click(action);
    expect(page.onToast).toHaveBeenCalledTimes(1);
    expect((await page.stored()).brief).toEqual(before.brief);
    expect(page.calls).not.toContain('update_brief');
    await page.click(action);
    await page.reopen();
    const latest = await page.stored();
    expect(latest.brief).toMatchObject({ productName: restore ? 'Original' : 'Local', promoCode: restore ? '' : 'Remote' });
    expect(latest.revision).toBe(before.revision + 1);
    expect(page.calls.filter(call => call === 'update_brief')).toHaveLength(1);
    expect(page.onToast).toHaveBeenCalledTimes(1);
    if (!restore) {
      await page.click('make with Agent');
      expect(page.copy).toHaveBeenCalledTimes(1);
    }
  } finally { await page.unmount(); }
});

it.each(['template', 'blank'])('links the original %s project after a workflow conflict', async mode => {
  const page = await editor();
  try {
    const projects = new Map<string, string>();
    const create = vi.fn(async ({ requestId, title }: { requestId: string; title?: string }) => {
      const first = !projects.size;
      const id = projects.get(requestId) ?? crypto.randomUUID();
      projects.set(requestId, id);
      if (first) {
        const run = await page.stored();
        await page.runs.updateRun({ runId: run.id, expectedRevision: run.revision,
          requestId: 'rename', changes: { title: 'Renamed' } });
      }
      return { id, title, revision: 1, versionId: 'v1' };
    });
    page.host.design = { create } as ScenarioHost['design'];
    const stepId = 'detail-page';
    const save = () => page.api().mutate('create-page', 'create_page', {
      stepId, mode, ...(mode === 'template' && { templateId: 'dashboard' }),
    });
    await act(async () => { await expect(save()).rejects.toMatchObject({ code: 'SCENARIO_CONFLICT' }); });
    const [original] = projects.values();
    await act(async () => { await save(); });
    await page.reopen();
    const run = await page.stored();
    expect(projects.size).toBe(1);
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
    expect(run.steps[stepId].links.designProjectId).toBe(original);
    expect(run.steps[stepId].iterations).toHaveLength(1);
    expect(page.calls.filter(call => call === 'create_page')).toHaveLength(2);
  } finally { await page.unmount(); }
});

it('leaves newer fields alone after confirming a lost Restore until another explicit Restore', async () => {
  const page = await editor();
  try {
    await page.version();
    await page.type('Changed');
    await page.advance(850);
    page.network.lose = true;
    await page.click('Restore');
    expect((await page.stored()).brief.productName).toBe('Original');
    await page.change({ promoCode: 'Other' });
    const before = await page.stored();
    await page.reopen();
    await page.advance(850);
    expect((await page.stored()).revision).toBe(before.revision);
    expect((await page.stored()).brief.promoCode).toBe('Other');
    await page.click('Restore');
    expect((await page.stored()).revision).toBe(before.revision + 1);
    expect((await page.stored()).brief.promoCode).toBe('');
  } finally { await page.unmount(); }
});

it('stops an Agent launch when a lost autosave conflicts with a later edit', async () => {
  const page = await editor(true);
  try {
    page.network.lose = true;
    await page.type('Local');
    await page.advance(850);
    await page.refresh();
    await page.change({ productName: 'Other' });
    await page.refresh();
    await page.click('make with Agent');
    expect(page.copy).not.toHaveBeenCalled();
    expect(page.field().value).toBe('Local');
    expect(page.onToast).toHaveBeenCalledTimes(1);
    expect((await page.stored()).brief.productName).toBe('Other');
  } finally { await page.unmount(); }
});

it('checks a replay against later versions even without a focus refresh', async () => {
  const page = await editor();
  try {
    page.network.lose = true;
    await page.version();
    const first = await page.stored();
    await page.runs.addIteration({ runId: first.id, expectedRevision: first.revision, requestId: 'remote', stepId: 'brief',
      iteration: { source: 'manual', outputs: [] } });
    await page.version();
    await page.reopen();
    const { iterations, activeIterationId } = (await page.stored()).steps.brief;
    expect(iterations).toHaveLength(2);
    expect(activeIterationId).toBe(iterations[1].id);
    expect(page.calls.filter(call => call === 'add_iteration')).toHaveLength(1);
  } finally { await page.unmount(); }
});

it('replays a lost version and a lost generation independently', async () => {
  const page = await editor();
  try {
    page.network.lose = true;
    await act(async () => { await expect(page.generate()).rejects.toThrow('Response lost'); });
    await page.refresh();
    page.network.lose = true;
    await page.version();
    await page.reopen();
    await act(async () => {
      await page.api().mutate('brief-revision', 'add_iteration', {
        stepId: 'product-images', iteration: { source: 'manual', outputs: [] },
      });
    });
    await page.version();
    await act(async () => { await page.generate(); });
    expect(page.assets).toHaveBeenCalledTimes(1);
    expect((await page.stored()).steps.brief.iterations).toHaveLength(1);
  } finally { await page.unmount(); }
});

it.each(['confirmed', 'remote', 'lost response'])('imports a live asset after removing an import whose response was lost (%s)', async removal => {
  const page = await editor();
  try {
    const add = () => page.api().mutate<{ poolItemIds: string[] }>('add-pool', 'add_pool', {
      items: [{ source: 'workspace', ref: { type: 'asset', assetId: 'tote', versionId: 'v1' } }],
    });
    page.network.lose = true;
    await act(async () => { await expect(add()).rejects.toThrow('Response lost'); });
    await page.refresh();
    const run = await page.stored();
    const removed = run.pool[0].id;
    if (removal === 'remote') {
      await page.runs.removePool({ runId: run.id, expectedRevision: run.revision, requestId: 'remote', poolItemId: removed });
    } else {
      page.network.lose = removal === 'lost response';
      await act(async () => {
        const result = page.api().mutate('remove-pool', 'remove_pool', { poolItemId: removed });
        if (removal === 'lost response') await expect(result).rejects.toThrow('Response lost');
        else await result;
      });
    }
    await act(async () => {
      const { poolItemIds } = await add();
      expect(poolItemIds).toEqual((await page.stored()).pool.map(item => item.id));
      expect(poolItemIds[0]).not.toBe(removed);
    });
  } finally { await page.unmount(); }
});

it('retries a committed setter without reporting a conflict', async () => {
  const page = await editor();
  try {
    const rename = () => page.api().mutate('rename-run', 'update_run', { changes: { title: 'New' } });
    page.network.lose = true;
    await act(async () => { await expect(rename()).rejects.toThrow('Response lost'); });
    await act(async () => { await rename(); });
    expect(page.api().run?.title).toBe('New');
    expect(page.onToast).not.toHaveBeenCalled();
  } finally { await page.unmount(); }
});
