// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DRAMA_AD_MODEL_PRESETS, type WorkflowAppRunRecord } from '../../../shared/workflow-apps';
import { I18nProvider } from '../i18n/I18n';
import { DramaAdQueuePanel } from './DramaAdQueuePanel';
import { ApproveQueueTasks } from './DramaQueueActions';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const preset = { ...DRAMA_AD_MODEL_PRESETS[0], shotUsd: 0.17 };
const run: WorkflowAppRunRecord = {
  appSlug: 'drama-ad', batchId: 'batch', runId: 'mine', workspaceId: 'workspace', userId: 'me',
  mode: 'confirm_turnaround', title: 'Seaside', status: 'awaiting_confirmation', currentStep: 'confirm_turnaround',
  input: { title: 'Seaside', videoModel: preset.modelId }, errorMessage: null, creditsCharged: 0,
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
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (label: string) => [...document.querySelectorAll('button')].find(b =>
  b.textContent === label || b.getAttribute('aria-label') === label)!;
const click = async (label: string) => act(async () => button(label).click());

async function panel(ownerId = 'me') {
  await act(async () => root.render(
    <I18nProvider>
      <DramaAdQueuePanel
        production runs={[run, other]} ownerId={ownerId} presets={[preset]} onRename={rename}
        queueScope="team" queueFilter="all" queueCounts={{ all: 2, review: 2, running: 0, done: 0, error: 0 }}
        filteredRuns={[run, other]} selectedRun={null} todayCompleted={0} runVideoModelLabel={() => 'Video'}
        onScopeChange={vi.fn()} onFilterChange={vi.fn()} onManualRefresh={vi.fn()}
        onBatchApprove={approve} onSelectRun={select} onOpenExport={vi.fn()}
      />
    </I18nProvider>,
  ));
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
  async function render(current = run, shotUsd = 0.17, blocked = false) {
    await act(async () => root.render(
      <I18nProvider>
        <ApproveQueueTasks runs={[current]} ownerId="me" presets={[{ ...preset, shotUsd }]} batchBlocked={blocked}
          onBatchApprove={approve} />
      </I18nProvider>,
    ));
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
