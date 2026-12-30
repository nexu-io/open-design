// @vitest-environment happy-dom
import { act, StrictMode, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GenerationJob, Modality } from '../../../shared/gateway';
import { I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { resetAccountSummaryCacheForTest, useAccountSummary } from './AccountSettings';
import { AccountSettings } from './AccountSettingsPanel';
import { AssetsPage } from './AssetsPage';
import { deferred } from './assetPageFixtures';
import { notifyGenerationCompletions, useGenerationBalanceRefresh } from './generationBalance';
import { dispatchPrivateAccountChanged, setPrivateSwrIdentity } from './swrCache';

const request = vi.hoisted(() => vi.fn());
vi.mock('./gatewayClient', () => ({ gatewayRequest: request }));
vi.mock('./assetClient', () => ({
  assetRequest: async ({ action }: { action: string }) => action === 'jobs'
    ? { jobs } : { assets: [], total: 0, nextOffset: null },
}));
vi.mock('../super-agent/GameBuildReadyNotice', () => ({ GameBuildReadyNotice: () => null }));

const job = (id: string, state: GenerationJob['state'], modality: Modality = 'video', provider = 'opendesign'): GenerationJob => ({
  id, state, modality, phase: state, prompt: id, parameters: {}, requestHash: id, createdAt: 1, updatedAt: 2, assets: [],
  model: { id, modelId: id, label: id, provider, mode: 'text-to-' + modality, modality, source: 'live' },
});
const summary = (balanceUsd: number, id = 'alice') => ({
  authenticated: true, user: { id }, billing: { plan: 'plus', balanceUsd }, activeWorkspace: { id: 'personal' },
});
const reads = () => request.mock.calls.filter(([path]) => path === 'account/summary?refresh=true').length;
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
let root: Root, host: HTMLElement, jobs: GenerationJob[];
let model: ReturnType<typeof useAccountSummary>;

function Shell({ assets = false, usage = false }) {
  const state = useAccountSummary();
  useEffect(() => { model = state; }, [state]);
  useGenerationBalanceRefresh(state.account?.state === 'signed-in', state.refresh);
  return <I18nProvider initialLocale="en">
    {assets && <AssetsPage active />}
    {usage && <AccountSettings subscription openProviders={() => {}} />}
  </I18nProvider>;
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  jobs = [];
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  request.mockReset().mockResolvedValue(summary(20));
  await act(async () => root.render(<Shell />));
  await act(async () => { await model.refresh(true, true); });
  expect(reads()).toBe(1);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity(null);
  setCachedCloudDisklessMode(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('refreshes once for a batch in the existing job list and once after settlement, even after leaving the generator', async () => {
  jobs = [job('old', 'completed'), job('clip', 'running'), job('photo', 'queued', 'image')];
  await act(async () => root.render(<Shell assets />));
  await advance(1_000);
  expect(reads()).toBe(1);
  jobs = [job('clip', 'completed'), job('photo', 'completed', 'image'), job('song', 'completed', 'audio')];
  await advance(2_000);
  expect(reads()).toBe(2);
  expect(model.account?.balance).toBe('20');
  await act(async () => root.render(<Shell usage />));
  expect(reads()).toBe(3);
  expect(host.textContent).toContain('$20.00');
  request.mockResolvedValue(summary(13));
  await advance(5_000);
  expect(host.textContent).toContain('$13.00');
  await advance(60_000);
  expect(reads()).toBe(4);
});

it('shares overlapping usage mounts but bypasses a settled billing snapshot on reopen', async () => {
  request.mockResolvedValue(summary(18));
  await act(async () => root.render(<StrictMode><Shell usage /></StrictMode>));
  expect(host.textContent).toContain('$18.00');
  expect(reads()).toBe(2);
  await act(async () => root.render(<StrictMode><Shell /></StrictMode>));
  request.mockResolvedValue(summary(12));
  await act(async () => root.render(<StrictMode><Shell usage /></StrictMode>));
  expect(host.textContent).toContain('$12.00');
  expect(reads()).toBe(3);
});

it.each(['image', 'video', 'audio'] as const)('merges completed %s callbacks and ignores old snapshots and unrelated jobs', async modality => {
  const done = job('first', 'completed', modality);
  notifyGenerationCompletions([], [done], false);
  notifyGenerationCompletions([done], [done, job('error', 'failed'), job('stop', 'cancelled'), job('other', 'completed', modality, 'custom')], true);
  await advance(6_000);
  expect(reads()).toBe(1);
  request.mockResolvedValue(summary(15));
  notifyGenerationCompletions([job('first', 'running', modality)], [done], false);
  notifyGenerationCompletions([done], [done, job('second', 'completed', modality)], true);
  await advance(500);
  expect(reads()).toBe(2);
  expect(model.account?.balance).toBe('15');
});

it('leaves grant-only completions to the existing grant refresh', async () => {
  const gift = job('gift', 'completed', 'image');
  gift.model.imageAccess = 'grant';
  notifyGenerationCompletions([], [gift], true);
  await advance(10_000);
  expect(reads()).toBe(1);
});

it('discards a pending read and cancels the settlement timer when switching accounts', async () => {
  const old = deferred<ReturnType<typeof summary>>();
  request.mockReturnValueOnce(old.promise);
  notifyGenerationCompletions([], [job('clip', 'completed')], true);
  await advance(500);
  expect(reads()).toBe(2);
  request.mockResolvedValue(summary(42, 'bob'));
  await act(async () => { dispatchPrivateAccountChanged(false); });
  await act(async () => old.resolve(summary(7)));
  await advance(10_000);
  expect(reads()).toBe(2);
  expect(model.account).toMatchObject({ userId: 'bob', balance: '42' });
});
