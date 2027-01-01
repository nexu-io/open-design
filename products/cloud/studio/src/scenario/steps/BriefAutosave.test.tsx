// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ScenarioError, ScenarioRuns, scenarioOperation, type ScenarioHost } from '../../../../gateway/scenario-runs';
import type { ScenarioReceipt } from '../../../../src/contracts/scenario-store';
import { useScenarioRun, type UseScenarioRunResult } from '../useScenarioRun';
import { ScenarioStudioView } from '../ScenarioStudioView';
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

async function editor(studio = false) {
  vi.useFakeTimers();
  const records = new Map<string, Record<string, unknown>>();
  const receipts = new Map<string, ScenarioReceipt>();
  const runs = new ScenarioRuns('/fixture', undefined, undefined, {
    list: async () => [...records.values()],
    read: async id => structuredClone(records.get(id) ?? null),
    save: async run => { records.set(run.id, structuredClone(run)); },
    readReceipt: async (scope, id) => receipts.get(scope + id) ?? null,
    writeReceipt: async (scope, id, receipt) => { receipts.set(scope + id, structuredClone(receipt)); },
    withLock: work => work(),
    bundles: {} as never,
  });
  const create = async (requestId: string) => (await runs.create({
    requestId, scenarioId: 'black-friday', brief: { productName: 'Original' },
  })).run.id;
  const a = await create('first');
  const b = await create('second');
  let state = 'queued';
  const assets = vi.fn(async () => ({ job: { id: 'job', state } }));
  const host = { assets } as ScenarioHost;
  const calls: string[] = [];
  const network = { delay: '', lose: false, release: Promise.withResolvers<void>() };
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body)).arguments.scenario;
    calls.push(request.command);
    if (network.delay === request.command) await network.release.promise;
    try {
      const result = await scenarioOperation(runs, request, host);
      if (network.lose) {
        network.lose = false;
        throw new TypeError('Response lost');
      }
      return Response.json(result);
    } catch (error) {
      if (!(error instanceof ScenarioError)) throw error;
      return Response.json({ error: error.message }, { status: 400 });
    }
  });
  const { props } = createStepProps('black-friday', 'brief');
  const onToast = vi.fn();
  let api!: UseScenarioRunResult;
  function Editor({ runId }: { runId: string }) {
    api = useScenarioRun({ scenarioId: 'black-friday', runId, active: true, locale: 'en',
      t: message => message, onRunCreated: vi.fn(), onToast });
    if (api.loading || api.run?.id !== runId) return null;
    if (studio) return <ScenarioStudioView scenario={api.scenario} run={api.run} api={api} toast={props.toast}
      poolItems={[]} onAddPoolItems={vi.fn()} onRemovePoolItem={vi.fn()} onOpenDesignProject={vi.fn()}
      onOpenMotionProject={vi.fn()} onCopyAgentPrompt={vi.fn()} onExportBundle={vi.fn()} exportingBundle={false} onOpenMcp={vi.fn()} />;
    return <BriefStep {...props} run={api.run} api={api} renderExportMenu={() => null} />;
  }
  const mounted = await mountStep(<Editor runId={a} />);
  const field = () => mounted.container.querySelector<HTMLInputElement>(studio ? '.om-studio-fields input' : '#brief-black-friday-productName')!;
  const stored = async () => (await runs.get(a)).run;
  return {
    network, calls, field, stored, onToast, assets, unmount: mounted.unmount,
    visible: () => api.run?.brief.productName,
    busy: (intent: string) => api.busy.has(intent),
    async reopen() {
      await mounted.rerender(<Editor runId={b} />);
      await mounted.rerender(<Editor runId={a} />);
    },
    type: (text: string) => act(async () => { field().focus(); setFieldValue(field(), text); }),
    blur: () => act(async () => field().blur()),
    version: () => act(async () => {
      [...mounted.container.querySelectorAll('button')].find(button => button.textContent?.includes('Save version'))!.click();
    }),
    advance: (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); }),
    change: async (brief: Record<string, string>) => runs.updateBrief({
      runId: a, expectedRevision: (await stored()).revision, brief, requestId: 'remote',
    }),
    refresh: () => act(async () => api.refresh()),
    generate: () => api.mutate('generate', 'generate', {
      stepId: 'product-images', modality: 'image', model: 'fixture', prompt: 'Tote',
    }),
    job: () => api.run?.steps['product-images'].iterations[0]?.job?.state,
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
