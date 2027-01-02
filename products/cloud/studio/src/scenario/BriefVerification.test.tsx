// @vitest-environment happy-dom
import { Activity, act, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findScenario } from '../../../shared/scenarios';
import { beginPrivateOwnerVerification, dispatchPrivateAccountChanged, isVerifyingPrivateOwner, setPrivateSwrIdentity, subscribePrivateSwrIdentity } from '../motion/swrCache';
import { ScenarioStudioView } from './ScenarioStudioView';
import type { BriefSaveRef } from './stepContract';
import { BriefStep } from './steps/BriefStep';
import { createStepProps, makeBaseRun, mountStep, setFieldValue } from './steps/stepTestHelpers';
import { useScenarioRun, type UseScenarioRunResult } from './useScenarioRun';

vi.mock('./adsTracking', () => ({ reportAdsClick: vi.fn(), reportAdsReferenceUpload: vi.fn() }));
vi.mock('./PoolItemPreview', () => ({ PoolItemPreviewDialog: () => null, PoolThumb: () => null }));
vi.mock('../motion/useIntegrationInfo', () => ({ useIntegrationInfo: () => ({ info: null }) }));
vi.mock('../motion/useMediaCatalog', () => ({ useMediaCatalog: () => ({ catalog: null }) }));

const owner = { userId: 'first', workspaceId: 'one' };
beforeEach(() => {
  vi.useFakeTimers();
  setPrivateSwrIdentity(owner);
});
afterEach(() => {
  setPrivateSwrIdentity(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const editors = { step: ['productName', 'input'], studio: ['idea', 'textarea'] } as const;

async function open(kind: keyof typeof editors, blank = false) {
  const [fieldId, tag] = editors[kind];
  let run = makeBaseRun('black-friday', { brief: blank ? {} : { [fieldId]: 'Original' } });
  const receipts = new Map<string, typeof run>();
  let runId = blank ? null : run.id;
  const writes: { revision: number; value: unknown }[] = [];
  const messages: string[] = [];
  const network: { lost: false | 'before' | 'after'; wait?: Promise<void> } = { lost: false };
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body)).arguments.scenario;
    if (request.command === 'update_brief') {
      writes.push({ revision: request.expectedRevision, value: request.brief[fieldId] });
      const lost = network.lost;
      if (lost === 'before') throw new TypeError('offline');
      const receipt = receipts.get(request.requestId);
      if (receipt) return Response.json({ run: receipt });
      if (request.expectedRevision !== run.revision) {
        return Response.json({ error: 'SCENARIO_CONFLICT: changed elsewhere' }, { status: 409 });
      }
      run = { ...run, revision: run.revision + 1, brief: { ...run.brief, ...request.brief } };
      const result = run;
      receipts.set(request.requestId, result);
      if (lost) throw new TypeError('offline');
      await network.wait;
      return Response.json({ run: result });
    }
    return Response.json({ run: structuredClone(run) });
  });
  let api!: UseScenarioRunResult;
  const briefSaveRef: BriefSaveRef = { current: null };
  let flushStudio: (() => Promise<boolean>) | null = null;
  function Editor() {
    api = useScenarioRun({ scenarioId: 'black-friday', runId, active: true, locale: 'en', resumeLatest: false,
      t: message => message, onRunCreated: id => { runId = id; }, onToast: message => messages.push(message), briefSaveRef });
    if (!api.run && !blank) return null;
    if (kind === 'step') {
      const { props } = createStepProps('black-friday', 'brief', { run: api.run });
      return <BriefStep {...props} run={api.run} api={api} briefSaveRef={briefSaveRef} renderExportMenu={() => null} />;
    }
    return <ScenarioStudioView scenario={findScenario('black-friday')!} run={api.run} api={api}
      toast={{ showToast: vi.fn() }} poolItems={[]} onAddPoolItems={vi.fn()} onRemovePoolItem={vi.fn()}
      onRegisterFlush={flush => { flushStudio = flush; }} onCreateProductDraft={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()}
      onCopyAgentPrompt={vi.fn()} onExportBundle={vi.fn()} exportingBundle={false} onOpenMcp={vi.fn()} />;
  }
  function Page() {
    const checking = useSyncExternalStore(subscribePrivateSwrIdentity, isVerifyingPrivateOwner);
    return <Activity mode={checking ? 'hidden' : 'visible'}><Editor /></Activity>;
  }
  const mounted = await mountStep(<Page />);
  const field = () => mounted.container.querySelector<HTMLInputElement>(
    kind === 'step' ? '#brief-black-friday-productName' : `${tag}[aria-label="Core idea"]`)!;
  return {
    writes, messages, network, field, unmount: mounted.unmount,
    saved: (id: string = fieldId) => run.brief[id],
    remote: (value: string, id: string = fieldId) => {
      run = { ...run, revision: run.revision + 1, brief: { ...run.brief, [id]: value } };
    },
    type: (value: string) => act(async () => setFieldValue(field(), value)),
    refresh: () => act(async () => api.refresh()),
    click: (label: string) => act(async () => {
      const button = [...mounted.container.querySelectorAll('button')].find(item => `${item.textContent} ${item.ariaLabel}`.includes(label))!;
      button.click();
      await vi.advanceTimersByTimeAsync(0);
    }),
    /** What changing the draft or mode does first. */
    leave: () => act(async () => { await (kind === 'studio' ? flushStudio!() : briefSaveRef.current!()?.catch(() => {})); }),
    wait: () => act(async () => { await vi.advanceTimersByTimeAsync(1_000); }),
    verify: (refresh = false) => act(async () => {
      beginPrivateOwnerVerification();
      dispatchPrivateAccountChanged(false);
      await Promise.resolve();
      setPrivateSwrIdentity(owner);
      if (refresh) await api.refresh();
    }),
  };
}

describe.each(Object.keys(editors) as (keyof typeof editors)[])('%s brief editor after an account check', kind => {
  it.each(['Local', '', '草稿 ✨', 'x'.repeat(4_000)])('does not resend a value rejected by a conflict (%#)', async value => {
    const page = await open(kind);
    await page.type(value);
    page.remote('Remote');
    await page.wait();
    expect(page.writes).toHaveLength(1);
    expect(page.messages).toContain('This workflow changed elsewhere. Showing the latest version.');
    await page.verify();
    await page.wait();
    await page.verify();
    await page.wait();
    expect(page.field().value).toBe(value);
    await page.unmount();
    await page.wait();
    expect(page.writes).toHaveLength(1);
    expect(page.saved()).toBe('Remote');
  });

  it.each([
    [false, false], [true, false], [true, true],
  ])('reports a conflict when the field changed during the check (interrupted save=%s, new draft=%s)', async (interrupted, blank) => {
    const page = await open(kind, blank);
    if (interrupted) page.network.lost = 'before';
    await page.type('Local');
    if (interrupted) await page.wait();
    page.network.lost = false;
    page.remote('Remote');
    await page.verify(true);
    await page.wait();
    expect(page.saved()).toBe('Remote');
    expect(page.field().value).toBe('Local');
    expect(page.messages).toContain('This workflow changed elsewhere. Showing the latest version.');
    await page.type('Mine');
    await page.wait();
    expect(page.saved()).toBe('Mine');
    await page.unmount();
    expect(page.saved()).toBe('Mine');
  });

  it('resumes an interrupted save when the field is unchanged', async () => {
    const page = await open(kind);
    page.network.lost = 'before';
    await page.type('Local');
    await page.wait();
    page.network.lost = false;
    page.remote('Other field', 'offer');
    await page.verify(true);
    await page.wait();
    expect(page.saved()).toBe('Local');
    await page.unmount();
  });

  it('accepts an interrupted save that was already stored', async () => {
    const page = await open(kind);
    page.network.lost = 'after';
    await page.type('Local');
    await page.wait();
    page.network.lost = false;
    await page.verify(true);
    await page.wait();
    expect(page.saved()).toBe('Local');
    expect(page.messages).toEqual([]);
    page.remote('Later');
    await page.verify(true);
    await page.wait();
    expect(page.field().value).toBe('Later');
    await page.unmount();
    expect(page.saved()).toBe('Later');
  });

  it.each([false, true])('keeps a competing value when the editor closes after an interrupted save (waited=%s)', async waited => {
    const page = await open(kind);
    page.network.lost = 'before';
    await page.type('Local');
    await page.wait();
    page.network.lost = false;
    page.remote('Remote');
    await page.verify();
    if (waited) await page.wait();
    await page.unmount();
    await page.wait();
    expect(page.saved()).toBe('Remote');
  });

  it.each(['', 'A', '草稿 ✨', 'x'.repeat(4_000)])('keeps an undo made while the earlier value is being saved (%#)', async value => {
    const page = await open(kind);
    const response = Promise.withResolvers<void>();
    page.network.wait = response.promise;
    await page.type(value);
    await page.wait();
    await page.type('Original');
    await page.verify();
    await page.wait();
    await act(async () => response.resolve());
    await page.wait();
    expect(page.field().value).toBe('Original');
    await page.unmount();
    expect(page.saved()).toBe('Original');
  });

  it('reports a conflict when another editor restores a value saved here earlier', async () => {
    const page = await open(kind);
    await page.type('A');
    await page.wait();
    page.remote('B');
    await page.verify(true);
    expect(page.field().value).toBe('B');
    await page.type('');
    page.remote('A');
    await page.verify(true);
    await page.wait();
    expect(page.saved()).toBe('A');
    expect(page.messages).toContain('This workflow changed elsewhere. Showing the latest version.');
    expect(page.field().value).toBe('');
    await page.unmount();
    await page.wait();
    expect(page.saved()).toBe('A');
  });

  it('saves a field first edited after the check', async () => {
    const page = await open(kind);
    page.remote('Remote');
    await page.verify(true);
    await page.type('Mine');
    await page.wait();
    expect(page.saved()).toBe('Mine');
    expect(page.messages).toEqual([]);
    await page.unmount();
  });

  it.each([
    ['before', false], ['before', true], ['after', false],
  ] as const)('keeps a competing value loaded before the check starts (%s, new draft=%s)', async (lost, blank) => {
    const page = await open(kind, blank);
    page.network.lost = lost;
    await page.type('Local');
    await page.wait();
    page.network.lost = false;
    page.remote('Remote');
    await page.refresh();
    await page.verify();
    await page.wait();
    expect(page.saved()).toBe('Remote');
    expect(page.field().value).toBe('Local');
    expect(page.messages).toContain('This workflow changed elsewhere. Showing the latest version.');
    await page.verify();
    await page.wait();
    await page.unmount();
    await page.wait();
    expect(page.saved()).toBe('Remote');
  });

  it.each(['', 'A', '草稿 ✨', 'x'.repeat(4_000)])('saves an edit after another editor changes a different field (%#)', async value => {
    for (const close of [false, true]) {
      const page = await open(kind);
      await page.type(value);
      page.remote('Other', 'offer');
      await page.wait();
      if (!close) await page.wait();
      await page.unmount();
      await page.wait();
      expect(page.saved()).toBe(value);
      expect(page.saved('offer')).toBe('Other');
    }
  });

  it.each([
    [false, false], [false, true], [true, false], [true, true],
  ])('keeps text typed after a save whose response was lost (saved again=%s, new draft=%s)', async (again, blank) => {
    const page = await open(kind, blank);
    page.network.lost = 'after';
    await page.type('First');
    await page.wait();
    page.network.lost = false;
    await page.type('Newer');
    if (again) await page.wait();
    await page.refresh();
    await page.unmount();
    await page.wait();
    expect(page.saved()).toBe('Newer');
  });

  it('keeps a value restored by another editor after a lost response', async () => {
    const page = await open(kind);
    page.network.lost = 'after';
    await page.type('First');
    await page.wait();
    page.network.lost = false;
    page.remote('Remote');
    page.remote('First');
    await page.type('Newer');
    await page.refresh();
    await page.leave();
    expect(page.field().value).toBe('Newer');
    await page.unmount();
    await page.wait();
    expect(page.saved()).toBe('First');
  });

  it('saves other fields while one field waits for a decision', async () => {
    const page = await open(kind);
    await page.type('Local');
    page.remote('Remote');
    await page.wait();
    page.remote('Other', 'offer');
    await page.refresh();
    await page.wait();
    await page.leave();
    expect(page.saved()).toBe('Remote');
    expect(page.field().value).toBe('Local');
    await page.type('Mine');
    await page.unmount();
    await page.wait();
    expect(page.saved()).toBe('Mine');
    expect(page.saved('offer')).toBe('Other');
  });

  it('keeps a competing value when opening a new draft after the conflict', async () => {
    const page = await open(kind);
    page.network.lost = 'before';
    await page.type('Local');
    await page.wait();
    page.network.lost = false;
    page.remote('Remote');
    await page.verify(true);
    await page.wait();
    for (let attempt = 0; attempt < 2; attempt++) {
      await page.leave();
      expect(page.saved()).toBe('Remote');
      expect(page.field().value).toBe('Local');
    }
    await page.type('Mine');
    await page.leave();
    expect(page.saved()).toBe('Mine');
    await page.unmount();
  });
});

it('reports a competing value before Save version replaces it', async () => {
  const page = await open('step');
  page.network.lost = 'before';
  await page.type('Local');
  await page.wait();
  page.network.lost = false;
  page.remote('Remote');
  await page.refresh();
  await page.click('Save version');
  expect(page.saved()).toBe('Remote');
  expect(page.messages).toContain('This workflow changed elsewhere. Showing the latest version.');
  await page.click('Save version');
  expect(page.saved()).toBe('Local');
  await page.unmount();
});
