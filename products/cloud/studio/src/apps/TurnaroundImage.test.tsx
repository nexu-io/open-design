// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPublicBase, renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import type { WorkflowAppRunRecord } from '../../../shared/workflow-apps';
import { I18nProvider } from '../i18n/I18n';
import { DramaTurnaroundTab } from './DramaTurnaroundTab';
import { TurnaroundImage, TurnaroundReview, useImageReview } from './TurnaroundImage';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const now = new Date().toISOString();
const run: WorkflowAppRunRecord = {
  appSlug: 'drama-ad', batchId: 'batch', runId: 'run', workspaceId: 'workspace', userId: 'me',
  mode: 'confirm_turnaround', title: 'Sample', status: 'awaiting_confirmation', currentStep: 'confirm_turnaround',
  input: { title: 'Sample' }, errorMessage: null, creditsCharged: 0,
  createdAt: now, updatedAt: now, createdAtMs: 0, updatedAtMs: 0,
  state: {
    steps: [], traces: [], outputs: {},
    turnaround: {
      version: 2, assetId: 'second', versionId: 'v2', url: '/old-link', prompt: '', status: 'succeeded',
      versions: [
        { version: 1, assetId: 'first', versionId: 'v1', prompt: '', createdAt: now },
        { version: 2, assetId: 'second', versionId: 'v2', prompt: '', createdAt: now },
      ],
    },
  },
};
let container: HTMLDivElement;
let root: Root;
const confirm = vi.fn();
const reroll = vi.fn();
const zoom = vi.fn();
const preview = () => container.querySelector<HTMLImageElement>('.od-wa-cast-img');
const thumbnail = () => container.querySelector<HTMLImageElement>('.queue img');
const approve = () => container.querySelector<HTMLButtonElement>('.od-wa-render-button')!;
const batchBlocked = () => container.querySelector('output')?.textContent === 'true';
const signal = (img: HTMLImageElement | null, type: 'load' | 'error') => act(() => {
  img!.dispatchEvent(new Event(type));
});

function BatchState() {
  return <output>{String(useImageReview().batchBlocked)}</output>;
}

function render(viewing: number | null = null, current = run) {
  act(() => root.render(
    <I18nProvider>
      <TurnaroundReview runs={[current]}>
        <BatchState />
        <div className="queue"><TurnaroundImage run={current} sheet={current.state.turnaround} /></div>
        <DramaTurnaroundTab
          selectedRun={current} videoModel="video" summary="" viewingCastVersion={viewing} castAdjustNote=""
          onOpenLightbox={zoom} onViewingCastVersionChange={vi.fn()} onCastAdjustNoteChange={vi.fn()}
          onConfirmRun={confirm} onRequestReroll={reroll}
        />
      </TurnaroundReview>
    </I18nProvider>,
  ));
}

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.head.querySelectorAll('meta[name="od-public-base"]').forEach(node => node.remove());
  resetPublicBaseCache();
  vi.clearAllMocks();
  vi.useRealTimers();
});

it('loads private per-version paths on a merged Studio host, without substituting V2 for V1', () => {
  const base = createPublicBase({
    origin: window.location.origin, pagePrefix: '/studio', apiPrefix: '/studio/_api/site',
    authPrefix: '/studio/_api/game', assetPrefix: '/studio-assets/game/abc',
  })!;
  document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta(base));
  resetPublicBaseCache();
  render(1);
  expect(preview()?.getAttribute('src')).toBe('/studio/_api/site/motion-api/assets/first/versions/v1/thumbnail?spec=w960_webp');
  expect(thumbnail()?.getAttribute('src')).toContain('/studio/_api/site/motion-api/assets/second/versions/v2/thumbnail');
  expect(approve().disabled).toBe(true);
  render(2);
  expect(preview()?.getAttribute('src')).toBe('/studio/_api/site/motion-api/assets/second/versions/v2/thumbnail?spec=w960_webp');
  expect(approve().disabled).toBe(false);
  render(1, { ...run, state: { ...run.state, turnaround: { ...run.state.turnaround!, versions: [] } } });
  expect(preview()).toBeNull();
  expect(approve().disabled).toBe(true);
});

it('blocks approvals on a broken preview and throughout automatic and manual reloads', () => {
  render();
  expect(preview()?.src).toContain('/thumbnail?spec=w960_webp');
  signal(preview(), 'error');
  expect(preview()?.src).toContain('/v2/file');
  signal(preview(), 'error');
  signal(thumbnail(), 'load');
  for (const delay of [800, 2200]) {
    expect(approve().disabled).toBe(true);
    act(() => { vi.advanceTimersByTime(delay); });
    signal(preview(), 'error');
  }
  expect(preview()).toBeNull();
  expect(approve().disabled).toBe(true);
  expect(batchBlocked()).toBe(true);
  act(() => container.querySelector<HTMLButtonElement>('[role=alert] button')!.click());
  expect(preview()?.src).toContain('/v2/thumbnail?spec=w960_webp');
  expect(approve().disabled).toBe(true);
  signal(preview(), 'load');
  expect(approve().disabled).toBe(false);
  expect(batchBlocked()).toBe(false);
  expect(confirm).not.toHaveBeenCalled();
  expect(reroll).not.toHaveBeenCalled();
});

it('a working alternate source stays zoomable and unlocks review without rerolling', () => {
  render();
  signal(thumbnail(), 'error');
  expect(thumbnail()?.src).toContain('/v2/file');
  signal(thumbnail(), 'error');
  expect(thumbnail()).toBeNull();
  expect(batchBlocked()).toBe(true);
  signal(preview(), 'error');
  signal(preview(), 'load');
  expect(approve().disabled).toBe(false);
  expect(batchBlocked()).toBe(false);
  act(() => preview()!.click());
  expect(zoom).toHaveBeenCalledWith(preview()?.getAttribute('src'));
  expect(reroll).not.toHaveBeenCalled();
});

it('late queue failures cannot invalidate a loaded preview', () => {
  render();
  signal(preview(), 'load');
  signal(thumbnail(), 'error');
  signal(thumbnail(), 'error');
  expect(approve().disabled).toBe(false);
  expect(batchBlocked()).toBe(false);
});

it('an incomplete restored checkpoint offers no paid approval or automatic regeneration', () => {
  render(null, { ...run, state: { ...run.state, turnaround: undefined } });
  expect(preview()).toBeNull();
  expect(approve().disabled).toBe(true);
  expect(batchBlocked()).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
  expect(reroll).not.toHaveBeenCalled();
});

it('revalidates a thumbnail when a running job reaches paid review', () => {
  render(null, { ...run, status: 'running' });
  const pending = thumbnail();
  signal(pending, 'error');
  render();
  expect(thumbnail()).not.toBe(pending);
  expect(thumbnail()?.src).toContain('/thumbnail?spec=w320');
  signal(thumbnail(), 'error');
  expect(batchBlocked()).toBe(true);
  signal(thumbnail(), 'load');
  expect(batchBlocked()).toBe(false);
});
