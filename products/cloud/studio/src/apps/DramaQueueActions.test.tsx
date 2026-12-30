// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkflowAppRunRecord } from '../../../shared/workflow-apps';
import type { Model } from '../../../shared/gateway';
import { DramaQuoteContext } from './dramaQuoteContext';
import { I18nProvider } from '../i18n/I18n';
import { DramaAdQueuePanel } from './DramaAdQueuePanel';
import { ApproveQueueTasks } from './DramaQueueActions';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const video: Model = {
  modelId: 'cinema', id: 'opendesign:cinema', provider: 'opendesign', label: 'Cinema', source: 'live',
  mode: 'text-to-video', modality: 'video', maxInputImages: 2,
  nativeOptions: { durations: [5, 8], ratios: ['9:16'], image_roles: ['reference'] },
};
const context = { scope: 'me', workspaceId: 'test', videoModels: [video], imageModels: [] };
let unit: number;
const fetchQuote = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
  const { items } = JSON.parse(String(init?.body));
  return Response.json({ estimates: items.map(({ id, durationSec }: { id: string; durationSec: number }) => ({
    id, costUsd: durationSec === 8 ? 0.41 : unit, exact: true, waived: false, batchCount: 1,
  })) });
});
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(350); });
const run: WorkflowAppRunRecord = {
  appSlug: 'drama-ad', batchId: 'batch', runId: 'mine', workspaceId: 'workspace', userId: 'me',
  mode: 'confirm_turnaround', title: 'Seaside', status: 'awaiting_confirmation', currentStep: 'confirm_turnaround',
  input: { title: 'Seaside', videoModel: video.id }, errorMessage: null, creditsCharged: 0,
  createdAt: '', updatedAt: '', createdAtMs: 0, updatedAtMs: 0,
  state: {
    steps: [], traces: [], outputs: {},
    turnaround: { prompt: 'Cast', version: 2, status: 'succeeded', url: 'cast.png' },
    scene: { prompt: 'Beach', version: 3, status: 'succeeded', url: 'scene.png' },
    shots: [1, 2].map(index => ({ slot: 'shot_' + index, index, label: 'Clip', version: 1,
      durationSec: 5, status: 'pending', dialogue: 'Hello.', visualPrompt: 'Wide shot.' })),
  },
};
const other = { ...run, userId: 'other', runId: 'theirs', title: 'Team task' };
const approve = vi.fn();
const rename = vi.fn(async () => true);
const select = vi.fn();
let container: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  unit = 0.17;
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchQuote);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (label: string) => [...document.querySelectorAll('button')].find(b =>
  b.textContent === label || b.getAttribute('aria-label') === label)!;
const click = async (label: string) => act(async () => button(label).click());

async function panel(ownerId = 'me') {
  await act(async () => root.render(
    <I18nProvider><DramaQuoteContext.Provider value={context}>
      <DramaAdQueuePanel
        production runs={[run, other]} ownerId={ownerId} onRename={rename}
        queueScope="team" queueFilter="all" queueCounts={{ all: 2, review: 2, running: 0, done: 0, error: 0 }}
        filteredRuns={[run, other]} selectedRun={null} todayCompleted={0} runVideoModelLabel={() => 'Video'}
        onScopeChange={vi.fn()} onFilterChange={vi.fn()} onManualRefresh={vi.fn()}
        onBatchApprove={approve} onSelectRun={select} onOpenExport={vi.fn()}
      />
    </DramaQuoteContext.Provider></I18nProvider>,
  ));
  await settle();
}

it('lets the owner rename a task without opening the card and ignores Enter from an active IME', async () => {
  await panel();
  expect(container.querySelector('button button')).toBeNull();
  expect(button('Rename "Team task"')).toBeUndefined();
  await click('Rename "Seaside"');
  const input = dialog()!.querySelector('input')!;
  expect(input.value).toBe('Seaside');
  expect(button('Save').disabled).toBe(true);
  const change = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await change('  ');
  expect(button('Save').disabled).toBe(true);
  await change('  夏日  ');
  const enter = async (isComposing: boolean) => act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing, bubbles: true }));
  });
  await enter(true);
  expect(rename).not.toHaveBeenCalled();
  await enter(false);
  expect(rename).toHaveBeenCalledExactlyOnceWith(run, { title: '夏日' });
  expect(select).not.toHaveBeenCalled();
  await panel('third');
  expect(button('Rename "Seaside"')).toBeUndefined();
  expect(button('Approve all')).toBeUndefined();
});

it('confirms only the signed-in owner’s pending clips at current workspace prices and supports cancel', async () => {
  await panel();
  await click('Approve all');
  expect(dialog()!.textContent).toContain('Seaside');
  expect(dialog()!.textContent).toContain('Est. $0.34');
  expect(dialog()!.textContent).toContain('Scene image V3');
  expect(dialog()!.textContent).not.toContain('Team task');
  await click('Cancel');
  expect(approve).not.toHaveBeenCalled();
  await click('Approve all');
  await click('Confirm and generate');
  expect(approve).toHaveBeenCalledOnce();
});

it('withdraws consent when any reviewed version, run, clip, price or preview changes', async () => {
  async function render(current = run, rate = 0.17, blocked = false) {
    unit = rate;
    await act(async () => root.render(
      <I18nProvider><DramaQuoteContext.Provider value={{ ...context, scope: 'plan-' + rate }}>
        <ApproveQueueTasks runs={[current]} ownerId="me" batchBlocked={blocked}
          onBatchApprove={approve} />
      </DramaQuoteContext.Provider></I18nProvider>,
    ));
    await settle();
  }
  for (const update of [
    () => render({ ...run, runId: 'another' }),
    () => render({ ...run, state: { ...run.state, scene: { ...run.state.scene!, version: 4 } } }),
    () => render({ ...run, state: { ...run.state, turnaround: { ...run.state.turnaround!, version: 5 } } }),
    () => render({ ...run, state: { ...run.state, shots: run.state.shots!.slice(1) } }),
    () => render(run, 0.25),
    () => render(run, 0.17, true),
  ]) {
    await render();
    await click('Approve all');
    expect(dialog()).not.toBeNull();
    await update();
    expect(dialog()).toBeNull();
    await render();
    expect(dialog()).toBeNull();
    expect(approve).not.toHaveBeenCalled();
  }
  await render({ ...run, input: { ...run.input, videoModel: 'no-price' } });
  expect(button('Approve all').disabled).toBe(true);
});

it('quotes each unsubmitted duration and blocks bulk approval on a missing price', async () => {
  const clip = run.state.shots![0];
  const current = { ...run, state: { ...run.state, shots: [
    clip, { ...clip, slot: 'B', index: 2, durationSec: 8 }, { ...clip, slot: 'C', index: 3, mediaJobId: 'paid' },
    { ...clip, slot: 'D', index: 4, stage: 'recovery_only' }, { ...clip, slot: 'E', index: 5, status: 'succeeded' as const },
  ] } };
  const render = (scope: string) => act(async () => root.render(
    <I18nProvider><DramaQuoteContext.Provider value={{ ...context, scope }}>
      <ApproveQueueTasks runs={[current]} ownerId="me" batchBlocked={false} onBatchApprove={approve} />
    </DramaQuoteContext.Provider></I18nProvider>,
  ));
  await render('fresh');
  expect(button('Approve all').disabled).toBe(true);
  await settle();
  await click('Approve all');
  expect(dialog()?.textContent).toContain('Est. $0.58');
  expect(dialog()?.textContent).toContain('2 clips');
  fetchQuote.mockResolvedValueOnce(Response.json({ estimates: [
    { id: '0', costUsd: 0.17, exact: true, waived: false, batchCount: 1 },
  ] }));
  await render('changed');
  await settle();
  expect(dialog()).toBeNull();
  expect(button('Approve all').disabled).toBe(true);
  expect(approve).not.toHaveBeenCalled();
});
