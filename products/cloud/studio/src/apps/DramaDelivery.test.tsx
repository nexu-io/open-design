// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { workflowAppsApiPath, workflowAssetContentPath, type WorkflowAppRunRecord } from '../../../shared/workflow-apps';
import { I18nProvider } from '../i18n/I18n';
import { DramaDelivery } from './DramaDelivery';
import type { DramaAdDeliverMode } from './dramaAdHelpers';
import { makeSampleRun } from './workflowAppRun.fixture';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const video = (slot: string) => ({
  slot, label: slot, kind: 'video' as const, mimeType: 'video/mp4', url: '/media/' + slot + '.mp4',
});
const base = makeSampleRun({ status: 'succeeded', currentStep: 'completed' });
const reference = { assetId: 'shop', versionId: 'r3' };
const completed: WorkflowAppRunRecord = {
  ...base,
  input: {
    ...base.input, sceneReference: reference, targetDurationSec: 13, visualRequirements: 'Morning light',
    visualReferences: [{ assetId: 'look', versionId: 'r2' }], productReference: { assetId: 'item', versionId: 'p1' },
  },
  state: {
    ...base.state, spentUsd: 0.3,
    plan: { title: base.title, visualStyle: 'Natural', characters: [], beats: [], srt: '1\n00:00:00,000 --> 00:00:01,000\nTest' },
    scene: { ...reference, version: 3, status: 'succeeded', prompt: 'Store', confirmedAt: base.updatedAt },
    shots: base.state.shots!.map((shot, i) => ({
      ...shot, status: 'succeeded', version: i + 1, url: i === 0 ? '/media/latest.mp4' : undefined,
    })),
    outputs: {
      ...base.state.outputs, shot_01: video('shot_01'), shot_02: video('shot_02'), final: video('final'),
      clean: { ...video('clean'), storageKey: 'speech' }, rough_cut: { ...video('rough_cut'), storageKey: 'speech' },
    },
  },
};
const runPath = workflowAppsApiPath('/drama-ad/runs/' + completed.runId);

async function render(run = completed) {
  const actions = {
    onCopy: vi.fn(), onExport: vi.fn(),
    onZoom: vi.fn(), onStitch: vi.fn(), onReroll: vi.fn(),
  };
  function Viewer() {
    const [mode, setMode] = useState<DramaAdDeliverMode>('final');
    return <DramaDelivery run={run} videoModel="Magi-2" mode={mode} selectMode={setMode}
      canReroll={shot => shot.index === 2} {...actions} />;
  }
  await act(async () => root.render(<I18nProvider initialLocale="en"><Viewer /></I18nProvider>));
  return actions;
}

function button(label: string, scope: Element = container) {
  const found = Array.from(scope.querySelectorAll('button')).find(b => b.textContent?.trim() === label);
  expect(found, label).toBeDefined();
  return found!;
}

function download(label: string, scope: Element = container) {
  return Array.from(scope.querySelectorAll('a[download]')).find(link => link.textContent?.trim() === label)
    ?.getAttribute('href');
}

function checkVersion(slot: string) {
  expect(container.querySelector('video[controls]')?.getAttribute('src')).toBe('/media/' + slot + '.mp4');
  expect(download('Download this version')).toBe(runPath + '/artifacts/' + slot + '?download=1');
}

it('switches the player and download together and keeps the full ZIP unfiltered', async () => {
  await render();
  expect(container.querySelector('.od-wa-delivery-meta')?.textContent).not.toContain('$0.30');
  checkVersion('final');
  await act(async () => button('Clean · Dialogue only').click());
  checkVersion('clean');
  expect(button('Clean · Dialogue only').getAttribute('aria-pressed')).toBe('true');
  expect(download('Download all assets (ZIP)')).toBe(runPath + '/export.zip');
  await act(async () => button('Final · Subtitles and music').click());
  checkVersion('final');
});

it('opens original clips on demand and previews or rerolls only the chosen segment', async () => {
  const actions = await render();
  const toggle = button('Original clips (2)');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(container.querySelectorAll('video')).toHaveLength(1);
  await act(async () => toggle.click());
  const first = container.querySelector('[role="group"][aria-label="Clip 01"]')!;
  const second = container.querySelector('[role="group"][aria-label="Clip 02"]')!;
  expect(first.textContent).toContain('0–8s');
  expect(second.textContent).toContain('8–13s');
  expect(second.textContent).toContain('V2');
  expect(first.querySelector('video')?.getAttribute('src')).toBe('/media/latest.mp4');
  expect(download('Download', second)).toBe(runPath + '/artifacts/shot_02?download=1');
  expect(button('Redo clip', first).disabled).toBe(true);
  await act(async () => button('Preview', second).click());
  const modal = document.querySelector('[role="dialog"]')!;
  expect(modal.querySelector('video')?.getAttribute('src')).toBe('/media/shot_02.mp4');
  await act(async () => modal.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
  expect(actions.onReroll).not.toHaveBeenCalled();
  await act(async () => button('Redo clip', second).click());
  expect(actions.onReroll).toHaveBeenCalledExactlyOnceWith(completed.state.shots![1]);
  await act(async () => button('Re-stitch (free)').click());
  expect(actions.onStitch).toHaveBeenCalledOnce();
  await act(async () => toggle.click());
  expect(container.querySelectorAll('video')).toHaveLength(1);
});

it('links original assets and shows approved images and script settings without editing controls', async () => {
  const actions = await render();
  await act(async () => button('Other assets · Images, subtitles and script').click());
  for (const [label, slot] of [
    ['Character turnaround', 'turnaround'], ['Scene image', 'scene'], ['Subtitles', 'subtitles'],
    ['Original script', 'script'], ['Storyboard', 'storyboard'],
  ]) {
    expect(download(label)).toBe(runPath + '/artifacts/' + slot + '?download=1');
  }
  expect(download('Rough Cut')).toBeUndefined();
  await act(async () => button('Choose files for ZIP').click());
  expect(actions.onExport).toHaveBeenCalledOnce();
  await act(async () => button('Approved turnaround and scene').click());
  expect(container.querySelector('img[alt="Character turnaround"]')).not.toBeNull();
  await act(async () => container.querySelector<HTMLImageElement>('img[alt="Scene image"]')!.click());
  expect(actions.onZoom).toHaveBeenCalledWith(workflowAssetContentPath('shop', 'r3'));
  expect(container.textContent).not.toMatch(/Adjust or regenerate|Replace image|Confirm & render/);
  await act(async () => button('Script and generation settings').click());
  expect(container.textContent).toContain(completed.input.script);
  expect(container.textContent).toContain('Morning light');
  expect(container.textContent).toContain('Target duration · 13s');
  await act(async () => button('Image 1').click());
  expect(actions.onZoom).toHaveBeenLastCalledWith(workflowAssetContentPath('look', 'r2'));
  await act(async () => button('Product photo').click());
  expect(actions.onZoom).toHaveBeenLastCalledWith(workflowAssetContentPath('item', 'p1'));
  expect(Array.from(container.querySelectorAll('.od-wa-pane-head button'), el => el.textContent?.trim())).toEqual(['Copy task']);
  await act(async () => button('Copy task').click());
  expect(actions.onCopy).toHaveBeenCalledExactlyOnceWith(completed);
});

it('keeps a legacy rough cut playable and omits unavailable files for a run without a scene or plan', async () => {
  await render({
    ...base, state: { ...base.state, shots: [], outputs: { turnaround: base.state.outputs.turnaround, rough_cut: video('rough_cut') } },
  });
  checkVersion('rough_cut');
  await act(async () => button('Other assets · Images, subtitles and script').click());
  expect(download('Original script')).toBe(runPath + '/artifacts/script?download=1');
  for (const name of ['Scene image', 'Rough Cut', 'Storyboard', 'Subtitles']) expect(download(name)).toBeUndefined();
  expect(container.textContent).not.toContain('Original clips');
  await act(async () => button('Character turnaround').click());
  expect(container.querySelector('img[alt="Character turnaround"]')).not.toBeNull();
  expect(container.querySelector('img[alt="Scene image"]')).toBeNull();
});
