// @vitest-environment happy-dom
// @vitest-environment-options {"url":"https://apps.open-design.ai/"}
import { simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GenerationJob } from '../../../shared/gateway';
import { safeLocalStorage } from '../utils/safeStorage';
import { PRIVATE_SCOPE_STORAGE_KEY } from './privateAccountStorage';
import { setPrivateSwrIdentity } from './swrCache';
import { gatewayRequest } from './gatewayClient';
import { acquireMediaJobReporter, queuePendingMediaJob } from './mediaJobReporter';

vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn() }));
const read = vi.mocked(gatewayRequest);
const report = vi.fn();
const ok = { ok: true, data: null };
const job = (changes: Partial<GenerationJob> = {}) => ({
  id: 'execution', modality: 'image', state: 'running', updatedAt: 1,
  prompt: 'private', progress: 25, ...changes,
} as GenerationJob);
const saved = job({ state: 'completed', updatedAt: 3, libraryAssets: [{ assetId: 'a', versionId: 'v' }] });
let lease: NonNullable<ReturnType<typeof acquireMediaJobReporter>>;
let online: boolean;
let hidden: boolean;
const hide = () => {
  hidden = true;
  simulateBrowserEvent(document, new Event('visibilitychange'));
};
const connect = (value: boolean) => {
  online = value;
  simulateBrowserEvent(window, new Event(value ? 'online' : 'offline'));
};

beforeEach(() => {
  vi.useFakeTimers();
  history.replaceState(null, '', '/create/text-to-image');
  hidden = false;
  online = true;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  vi.stubGlobal('odJobsV1', { report });
  report.mockReset().mockResolvedValue(ok);
  read.mockReset();
  lease = acquireMediaJobReporter()!;
});
afterEach(() => {
  lease.release();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('does not attach to browsers or legacy clients', () => {
  const listen = vi.spyOn(window, 'addEventListener');
  for (const host of [undefined, {}, { report: 1 }]) {
    vi.stubGlobal('odJobsV1', host);
    expect(acquireMediaJobReporter()).toBeUndefined();
  }
  expect(listen).not.toHaveBeenCalled();
});

it('only registers new direct active image and video executions and projects scalar fields', () => {
  const r = lease.reporter;
  r.beginPoll()!([saved, job()]);
  r.created(saved);
  r.created(job({ modality: 'audio' }));
  r.created(job({ library: { conversationId: 'chat' } as GenerationJob['library'] }));
  r.created(job());
  r.created(job({ id: 'clip', state: 'queued', modality: 'video' }));
  expect(report.mock.calls).toEqual([
    [{ jobId: 'opengame/image/execution', state: 'RUNNING', seq: 0, progress: 0.25 }],
    [{ jobId: 'opengame/video/clip', state: 'QUEUED', seq: 0, progress: 0.25 }],
  ]);
});

it('ignores old snapshots, waits for saving, and locks the terminal state', async () => {
  const r = lease.reporter;
  r.created(job());
  await vi.advanceTimersByTimeAsync(2500);
  r.beginPoll()!([job({ ...saved, updatedAt: 2, savePending: true })]);
  r.beginPoll()!([job({ state: 'failed' })]);
  expect(report.mock.calls.at(-1)?.[0].state).toBe('RUNNING');
  r.beginPoll()!([saved]);
  await vi.advanceTimersByTimeAsync(500);
  r.created(job());
  r.beginPoll()!([saved]);
  expect(report.mock.calls.at(-1)?.[0]).toEqual({ jobId: 'opengame/image/execution', state: 'SUCCEEDED', seq: 2 });
  expect(report).toHaveBeenCalledTimes(3);
});

it.each([() => { throw Error(); }, () => Promise.reject(Error()), () => ({ ok: false }), () => ({ ok: true })])(
  'keeps failed or invalid acknowledgements out of hidden polling', async fail => {
    report.mockImplementation(fail);
    lease.reporter.created(job());
    hide();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).not.toHaveBeenCalled();
  },
);

it('shares one hidden heartbeat and stops after a terminal snapshot', async () => {
  const second = acquireMediaJobReporter()!;
  expect(second.reporter).toBe(lease.reporter);
  second.release();
  read.mockResolvedValueOnce({ job: job() }).mockResolvedValueOnce({ job: saved });
  lease.reporter.created(job());
  hide();
  await vi.advanceTimersByTimeAsync(29_999);
  expect(read).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(read).toHaveBeenCalledTimes(1);
  expect(report.mock.calls[1][0].seq).toBe(1);
  await vi.advanceTimersByTimeAsync(90_000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(report.mock.calls[2][0].state).toBe('SUCCEEDED');
});

it('invalidates pre-offline reads and requires a new snapshot on reconnect', async () => {
  const r = lease.reporter;
  r.created(job());
  await vi.advanceTimersByTimeAsync(500);
  const old = r.beginPoll()!;
  hide();
  connect(false);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(read).not.toHaveBeenCalled();
  read.mockResolvedValueOnce({ job: job({ state: 'cancelled', updatedAt: 2 }) });
  connect(true);
  old([saved]);
  expect(report).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(0);
  expect(report.mock.calls[1][0].state).toBe('CANCELLED');
});

it('drops pending reads and timers at the account boundary', async () => {
  const r = lease.reporter;
  let finish!: (value: unknown) => void;
  read.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  r.created(job());
  hide();
  await vi.advanceTimersByTimeAsync(30_000);
  const old = r.beginPoll()!;
  r.reset();
  finish({ job: saved });
  old([saved]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(read).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenCalledTimes(1);
});

it('recovers executions outside the history page without polling unrelated IDs', async () => {
  const r = lease.reporter;
  r.created(job());
  read.mockResolvedValueOnce({ job: saved });
  await vi.advanceTimersByTimeAsync(30_000);
  r.beginPoll()!([job({ id: 'unrelated' })]);
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0][2]).toMatchObject({ arguments: { action: 'status', jobId: 'execution' } });
  expect(report.mock.calls[1][0].state).toBe('SUCCEEDED');
});

it('ignores a superseded list read with the same server timestamp', async () => {
  const r = lease.reporter;
  const older = r.beginPoll()!;
  r.created(job());
  await vi.advanceTimersByTimeAsync(1000);
  older([job({ state: 'failed' })]);
  expect(report).toHaveBeenCalledTimes(1);
});

it('does not poll before acknowledgement or resurrect a task after a late reply', async () => {
  let accept!: (value: unknown) => void;
  report.mockReturnValueOnce(new Promise(resolve => { accept = resolve; }));
  lease.reporter.created(job());
  hide();
  await vi.advanceTimersByTimeAsync(30_000);
  lease.reporter.reset();
  accept(ok);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(read).not.toHaveBeenCalled();
});

it.each([
  ['image', saved, 'SUCCEEDED'],
  ['video', job({ modality: 'video', state: 'failed', updatedAt: 2 }), 'FAILED'],
] as const)('checks the %s job once on focus without resubmitting', async (modality, result, state) => {
  lease.reporter.created(job({ modality }));
  await vi.advanceTimersByTimeAsync(1000);
  read.mockResolvedValue({ job: result });
  simulateBrowserEvent(window, new Event('focus'));
  await vi.advanceTimersByTimeAsync(500);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0][2]).toEqual({
    name: 'openmotion_assets_use', channel: 'gui', arguments: { action: 'status', jobId: 'execution' },
  });
  expect(report.mock.calls.at(-1)?.[0].state).toBe(state);
  expect(read.mock.calls.filter(([, , body]) => JSON.stringify(body).includes('generate'))).toHaveLength(0);
});

it('coalesces online, visible, pageshow and focus and only reads the tracked execution', async () => {
  lease.reporter.created(job());
  hide();
  connect(false);
  await vi.advanceTimersByTimeAsync(1000);
  read.mockResolvedValue({ job: saved });
  connect(true);
  hidden = false;
  simulateBrowserEvent(document, new Event('visibilitychange'));
  simulateBrowserEvent(window, new Event('pageshow'));
  simulateBrowserEvent(window, new Event('focus'));
  await vi.advanceTimersByTimeAsync(1000);
  expect(read.mock.calls.map(([, , body]) => body)).toEqual([
    { name: 'openmotion_assets_use', channel: 'gui', arguments: { action: 'status', jobId: 'execution' } },
  ]);
  expect(report.mock.calls.at(-1)?.[0].state).toBe('SUCCEEDED');
});

it('keeps the latest snapshot through a missing bridge and deduplicates accepted states', async () => {
  const r = lease.reporter;
  report.mockResolvedValueOnce({ ok: false });
  r.created(job({ state: 'queued' }));
  await vi.advanceTimersByTimeAsync(500);
  vi.stubGlobal('odJobsV1', undefined);
  r.beginPoll()!([job({ updatedAt: 2 })]);
  simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
  vi.stubGlobal('odJobsV1', { report });
  read.mockResolvedValue({ job: job({ updatedAt: 2 }) });
  simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
  await vi.advanceTimersByTimeAsync(600);
  simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
  await vi.advanceTimersByTimeAsync(600);
  expect(report.mock.calls.map(([input]) => input.state)).toEqual(['QUEUED', 'RUNNING']);
  expect(read).toHaveBeenCalledTimes(2);
});

it.each([
  [{ ok: false, error: { retryable: false } }, 1],
  [{ ok: true }, 1],
] as const)('limits unsuccessful acknowledgements for %j', async (response, count) => {
  report.mockResolvedValue(response);
  read.mockResolvedValue({ job: job() });
  lease.reporter.created(job());
  for (let i = 0; i < 6; i++) {
    await vi.advanceTimersByTimeAsync(600);
    simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
  }
  await vi.advanceTimersByTimeAsync(600);
  expect(report).toHaveBeenCalledTimes(count);
  expect(read).toHaveBeenCalledTimes(count - 1);
});

it.each(['before', 'after'])('sends the current sample to a bridge replaced %s the active acknowledgement', async timing => {
  const r = lease.reporter;
  r.created(job({ state: 'queued' }));
  await vi.advanceTimersByTimeAsync(500);
  r.beginPoll()!([job({ updatedAt: 2 })]);
  if (timing === 'after') await vi.advanceTimersByTimeAsync(0);
  const replacement = vi.fn().mockResolvedValue(ok);
  vi.stubGlobal('odJobsV1', { report: replacement });
  r.ready();
  if (timing === 'before') await vi.advanceTimersByTimeAsync(0);
  const active = { jobId: 'opengame/image/execution', state: 'RUNNING', progress: 0.25, seq: 2 };
  expect(replacement).toHaveBeenCalledExactlyOnceWith(active);
  r.ready();
  r.beginPoll()!([saved]);
  await vi.advanceTimersByTimeAsync(500);
  vi.stubGlobal('odJobsV1', { report: replacement });
  r.ready();
  r.beginPoll()!([saved]);
  await vi.advanceTimersByTimeAsync(500);
  expect(replacement.mock.calls).toEqual([[active], [{ jobId: active.jobId, state: 'SUCCEEDED', seq: 3 }]]);
});

it('handles a replacement bridge becoming ready before the previous channel closes', async () => {
  const first = Promise.withResolvers<{ ok: boolean }>();
  report.mockReturnValueOnce(first.promise);
  const r = lease.reporter;
  r.created(job({ state: 'queued' }));
  const replacement = vi.fn().mockResolvedValue(ok);
  vi.stubGlobal('odJobsV1', { report: replacement });
  r.ready();
  r.beginPoll()!([job({ updatedAt: 2 })]);
  first.resolve({ ok: false });
  await vi.advanceTimersByTimeAsync(1200);
  expect(replacement).toHaveBeenCalledExactlyOnceWith({
    jobId: 'opengame/image/execution', state: 'RUNNING', progress: 0.25, seq: 1,
  });
  r.beginPoll()!([saved]);
  await vi.advanceTimersByTimeAsync(1200);
  expect(replacement).toHaveBeenLastCalledWith({ jobId: 'opengame/image/execution', state: 'SUCCEEDED', seq: 2 });
});

it.each([401, 403])('discards pending retries after status access is denied with %i', async status => {
  report.mockResolvedValueOnce({ ok: false });
  lease.reporter.created(job());
  await vi.advanceTimersByTimeAsync(500);
  read.mockRejectedValueOnce({ status });
  simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
  await vi.advanceTimersByTimeAsync(600);
  lease.reporter.ready();
  lease.reporter.beginPoll()!([saved]);
  expect(report).toHaveBeenCalledTimes(1);
});

it.each(['late install', 'closed channel'])('requires an accepted active sample before completion after %s', async timing => {
  const queued = job({ state: 'queued' });
  const ack = Promise.withResolvers<typeof ok>();
  if (timing === 'closed channel') {
    report.mockResolvedValueOnce({ ok: false });
    lease.reporter.created(queued);
    await vi.advanceTimersByTimeAsync(600);
    lease.reporter.beginPoll()!([saved]);
    vi.stubGlobal('odJobsV1', { report });
    report.mockClear();
  }
  report.mockReturnValueOnce(ack.promise);
  if (timing === 'late install') lease.reporter.created(queued, saved);
  else lease.reporter.ready();
  await vi.advanceTimersByTimeAsync(2000);
  expect(report.mock.calls.map(([input]) => input.state)).toEqual(['QUEUED']);
  ack.resolve(ok);
  await vi.advanceTimersByTimeAsync(500);
  expect(report.mock.calls.map(([input]) => input.state)).toEqual(['QUEUED', 'SUCCEEDED']);
});

it.each([false, true])('waits a full rate window after the response despite wakeups (%s)', async wake => {
  const delay = Promise.withResolvers<{ ok: boolean; error: { retryable: boolean } }>();
  report.mockReturnValueOnce(delay.promise);
  lease.reporter.created(job());
  await vi.advanceTimersByTimeAsync(150);
  delay.resolve({ ok: false, error: { retryable: true } });
  read.mockResolvedValue({ job: saved });
  for (let i = 0; i < 5; i++) {
    await vi.advanceTimersByTimeAsync(205);
    if (wake) {
      lease.reporter.ready();
      simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
    }
  }
  await vi.advanceTimersByTimeAsync(74); // 1099 ms since the response.
  expect(report).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(report).toHaveBeenLastCalledWith({ jobId: 'opengame/image/execution', state: 'RUNNING', progress: 0.25, seq: 1 });
  await vi.advanceTimersByTimeAsync(500);
  expect(report.mock.calls.map(([input]) => [input.seq, input.state])).toEqual(
    wake ? [[0, 'RUNNING'], [1, 'RUNNING'], [2, 'SUCCEEDED']] : [[0, 'RUNNING'], [1, 'RUNNING']],
  );
});

it('automatically retries a hidden timeout and reads completion on the same bridge', async () => {
  report.mockResolvedValueOnce({ ok: false });
  read.mockResolvedValue({ job: saved });
  lease.reporter.created(job());
  hide();
  await vi.advanceTimersByTimeAsync(91_000);
  expect(report.mock.calls.map(([input]) => input.state)).toEqual(['RUNNING', 'RUNNING', 'SUCCEEDED']);
  expect(read).toHaveBeenCalledTimes(1);
});

async function startHiddenTerminalRetries() {
  report.mockResolvedValueOnce(ok).mockResolvedValue({ ok: false });
  read.mockResolvedValue({ job: saved });
  lease.reporter.created(job());
  hide();
  await vi.advanceTimersByTimeAsync(500);
  lease.reporter.beginPoll()!([saved]);
}

function wake(signal: string) {
  if (signal === 'ready') lease.reporter.ready();
  else simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
}

it.each(['ready', 'reconcile'])('keeps the first %s after pausing inside the previous recovery window', async signal => {
  await startHiddenTerminalRetries();
  await vi.advanceTimersByTimeAsync(2100);
  wake('reconcile'); // 2600 ms, just before the third failure at 2700 ms.
  await vi.advanceTimersByTimeAsync(200);
  expect(report).toHaveBeenCalledTimes(4);
  expect(read).toHaveBeenCalledTimes(1);
  report.mockResolvedValue(ok);
  wake(signal);
  await vi.advanceTimersByTimeAsync(999);
  expect(read).toHaveBeenCalledTimes(2);
  expect(report).toHaveBeenCalledTimes(4);
  await vi.advanceTimersByTimeAsync(1);
  expect(report).toHaveBeenLastCalledWith({ jobId: 'opengame/image/execution', state: 'SUCCEEDED', seq: 4 });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(report).toHaveBeenCalledTimes(5);
  expect(read.mock.calls.map(([, , body]) => body)).toEqual(Array(2).fill({
    name: 'openmotion_assets_use', channel: 'gui', arguments: { action: 'status', jobId: 'execution' },
  }));
});

it('cancels the pending recovery timer when the last page releases the reporter', async () => {
  await startHiddenTerminalRetries();
  await vi.advanceTimersByTimeAsync(2300);
  wake('ready');
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(1);
  lease.release();
  lease = acquireMediaJobReporter()!;
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(2000);
  expect(report).toHaveBeenCalledTimes(4);
});

it.each([
  ['ready', 89_999], ['ready', 91_500], ['reconcile', 89_999], ['reconcile', 91_500],
] as const)('settles once via %s at %i ms without renewing the desktop sample', async (signal, age) => {
  await startHiddenTerminalRetries();
  await vi.advanceTimersByTimeAsync(age - 500);
  expect(report).toHaveBeenCalledTimes(4);
  expect(read).not.toHaveBeenCalled();
  report.mockResolvedValue(ok);
  for (let i = 0; i < 3; i++) wake(signal);
  await vi.advanceTimersByTimeAsync(0);
  expect(report).toHaveBeenLastCalledWith({ jobId: 'opengame/image/execution', state: 'SUCCEEDED', seq: 4 });
  await vi.advanceTimersByTimeAsync(60_000);
  wake(signal);
  await vi.advanceTimersByTimeAsync(2000);
  expect(read.mock.calls.map(([, , body]) => body)).toEqual([
    { name: 'openmotion_assets_use', channel: 'gui', arguments: { action: 'status', jobId: 'execution' } },
  ]);
  expect(report.mock.calls.map(([input]) => input.state)).toEqual(['RUNNING', 'SUCCEEDED', 'SUCCEEDED', 'SUCCEEDED', 'SUCCEEDED']);
  expect(vi.getTimerCount()).toBe(0);
});

it('resumes a paused initial report without adopting the terminal snapshot as its first sample', async () => {
  report.mockResolvedValue({ ok: false });
  lease.reporter.created(job());
  hide();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(report).toHaveBeenCalledTimes(3);
  report.mockResolvedValue(ok);
  read.mockResolvedValue({ job: saved });
  lease.reporter.ready();
  await vi.advanceTimersByTimeAsync(1000);
  expect(read).toHaveBeenCalledTimes(1);
  expect(report.mock.calls.slice(3).map(([input]) => input.state)).toEqual(['RUNNING', 'SUCCEEDED']);
});

it('uses separate retry budgets for an active sample and its terminal update', async () => {
  for (let i = 0; i < 2; i++) report.mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce(ok);
  lease.reporter.created(job(), saved);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(report.mock.calls.map(([input]) => input.state)).toEqual(['RUNNING', 'RUNNING', 'RUNNING', 'SUCCEEDED', 'SUCCEEDED', 'SUCCEEDED']);
});

it('stops immediately on permanent rejection even after an accepted sample', async () => {
  report.mockResolvedValueOnce(ok).mockResolvedValue({ ok: false, error: { retryable: false } });
  lease.reporter.created(job({ state: 'queued' }));
  await vi.advanceTimersByTimeAsync(500);
  lease.reporter.beginPoll()!([job({ updatedAt: 2 })]);
  await vi.advanceTimersByTimeAsync(2000);
  lease.reporter.ready();
  lease.reporter.beginPoll()!([saved]);
  expect(report).toHaveBeenCalledTimes(2);
});

it('removes the target when the host explicitly rejects terminal delivery', async () => {
  const targets = vi.fn();
  const unbind = lease.reporter.bind({ targets, snapshot: vi.fn(), removed: vi.fn(), unavailable: vi.fn() });
  report.mockResolvedValueOnce(ok)
    .mockResolvedValueOnce({ ok: false, error: { retryable: true } })
    .mockResolvedValueOnce({ ok: false, error: { retryable: false } });
  lease.reporter.created(job(), saved);
  await vi.advanceTimersByTimeAsync(1600);
  expect(report).toHaveBeenCalledTimes(3);
  expect(targets.mock.lastCall?.[0]).toEqual([]);
  unbind();
});

it('bounds pre-bridge snapshots to the first sixteen direct jobs and excludes submission data', () => {
  const pending = new Map();
  for (let i = 0; i < 17; i++) queuePendingMediaJob(pending, job({ id: String(i) }));
  expect(pending.size).toBe(16);
  expect(pending.has('16')).toBe(false);
  expect(JSON.stringify([...pending.values()])).not.toContain('private');
});

it('bounds automatic retries for a bare transport failure without wakeups', async () => {
  report.mockResolvedValue({ ok: false });
  lease.reporter.created(job());
  await vi.advanceTimersByTimeAsync(60_000);
  expect(report).toHaveBeenCalledTimes(3);
  expect(read).not.toHaveBeenCalled();
});

it('sends the latest terminal after rate limiting an intermediate update without a wakeup', async () => {
  report.mockResolvedValueOnce(ok).mockResolvedValueOnce({ ok: false, error: { retryable: true } });
  const r = lease.reporter;
  r.created(job({ state: 'queued' }));
  await vi.advanceTimersByTimeAsync(500);
  r.beginPoll()!([job({ updatedAt: 2 })]);
  await vi.advanceTimersByTimeAsync(100);
  r.beginPoll()!([saved]);
  await vi.advanceTimersByTimeAsync(999);
  expect(report).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(report.mock.calls.map(([input]) => [input.seq, input.state])).toEqual([[0, 'QUEUED'], [1, 'RUNNING'], [2, 'SUCCEEDED']]);
});

it('does not substitute the saving indicator for the actual submission sample', async () => {
  const r = lease.reporter;
  r.created(job({ state: 'queued' }), job({ ...saved, updatedAt: 2, savePending: true }));
  await vi.advanceTimersByTimeAsync(500);
  r.beginPoll()!([saved]);
  await vi.advanceTimersByTimeAsync(500);
  expect(report.mock.calls.map(([input]) => input.state)).toEqual(['QUEUED', 'SUCCEEDED']);
});

it.each([false, true])('increments sequence numbers after unknown delivery (host accepted: %s)', async accepted => {
  const targets = vi.fn();
  const snapshot = vi.fn();
  const unbind = lease.reporter.bind({ targets, snapshot, removed: vi.fn(), unavailable: vi.fn() });
  let lastSeq = -1;
  let notifications = 0;
  const denied = { ok: false, error: { retryable: false } };
  report.mockImplementation(async ({ seq, state }) => {
    const timeout = seq === 0 || seq === 2;
    if (timeout && !accepted) return { ok: false };
    if (seq <= lastSeq || notifications) return denied;
    lastSeq = seq;
    if (state === 'SUCCEEDED') notifications++;
    return timeout ? { ok: false } : ok;
  });
  lease.reporter.created(job());
  await vi.advanceTimersByTimeAsync(1100);
  lease.reporter.beginPoll()!([saved]);
  await vi.advanceTimersByTimeAsync(1600);
  expect(report.mock.calls.map(([input]) => [input.seq, input.state])).toEqual([
    [0, 'RUNNING'], [1, 'RUNNING'], [2, 'SUCCEEDED'], [3, 'SUCCEEDED'],
  ]);
  expect(await report.mock.results[3].value).toEqual(accepted ? denied : ok);
  wake('ready');
  wake('reconcile');
  await vi.advanceTimersByTimeAsync(60_000);
  expect(notifications).toBe(1);
  expect(report).toHaveBeenCalledTimes(4);
  expect(read).not.toHaveBeenCalled();

  const { jobId } = report.mock.calls[accepted ? 2 : 3][0];
  expect(targets.mock.lastCall?.[0]).toEqual([{ id: saved.id, jobId }]);
  read.mockResolvedValue({ job: saved });
  expect(await lease.reporter.resolveTarget(saved.id, new AbortController().signal)).toBe(true);
  expect(snapshot).toHaveBeenCalledExactlyOnceWith(saved);
  unbind();
});

it('stops an idle hidden heartbeat without a bridge and restarts it on a valid ready', async () => {
  lease.reporter.created(job());
  hide();
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(1);
  vi.stubGlobal('odJobsV1', undefined);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(vi.getTimerCount()).toBe(0);
  wake('ready');
  wake('reconcile');
  expect(vi.getTimerCount()).toBe(0);
  expect(read).not.toHaveBeenCalled();
  vi.stubGlobal('odJobsV1', { report });
  read.mockResolvedValue({ job: saved });
  wake('ready');
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(read).toHaveBeenCalledTimes(1);
  expect(report.mock.calls.at(-1)?.[0].state).toBe('SUCCEEDED');
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps user content, fragments and non-canonical destinations outside the reporter', () => {
  for (const path of ['/create/text-to-image#detail', '/create/text-to-image#', '/preview', '/share', '/game', '/motion', '/design', '/studio/create/text-to-image']) {
    history.replaceState(null, '', path);
    expect(acquireMediaJobReporter(), path).toBeUndefined();
  }
  history.replaceState(null, '', '/create/text-to-image?tab=library');
  vi.spyOn(location, 'origin', 'get').mockReturnValue('https://preview.example.org');
  expect(acquireMediaJobReporter()).toBeUndefined();
});

it('ignores non-execution identifiers and preserves unknown progress', () => {
  for (const id of ['https://example.org/', 'x?query', 'x#hash', 'a b', 'x'.repeat(242)]) lease.reporter.created(job({ id }));
  lease.reporter.created({ ...job(), progress: Number.NaN });
  expect(report).toHaveBeenCalledExactlyOnceWith({ jobId: 'opengame/image/execution', state: 'RUNNING', seq: 0 });
});

it('defers new submissions when fast completions fill the rolling call limit', async () => {
  const r = lease.reporter;
  const batch = (offset: number) => Array.from({ length: 16 }, (_, i) => job({ id: String(offset + i) }));
  for (const offset of [0, 16]) {
    const entries = batch(offset);
    for (const entry of entries) r.created(entry);
    await vi.advanceTimersByTimeAsync(500);
    r.beginPoll()!(entries.map(entry => ({ ...saved, id: entry.id })));
    await vi.advanceTimersByTimeAsync(0);
  }
  for (const entry of batch(32)) r.created(entry);
  expect(report).toHaveBeenCalledTimes(76);
  await vi.advanceTimersByTimeAsync(500);
  expect(report).toHaveBeenCalledTimes(80);
});

it('stops before the storage event when another tab switches workspace', async () => {
  lease.release();
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'one' });
  lease = acquireMediaJobReporter()!;
  try {
    lease.reporter.created(job());
    await vi.advanceTimersByTimeAsync(500);
    report.mockClear();
    read.mockResolvedValue({ job: saved });
    safeLocalStorage()!.setItem(PRIVATE_SCOPE_STORAGE_KEY, 'second:two');
    simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
    await vi.advanceTimersByTimeAsync(500);
    expect(report).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  } finally {
    setPrivateSwrIdentity(null);
  }
});

it('retires a missing job, stops its heartbeat and admits a waiting direct submission', async () => {
  const r = lease.reporter;
  const targets = vi.fn();
  const unbind = r.bind({ targets, snapshot: vi.fn(), removed: vi.fn(), unavailable: vi.fn() });
  for (let i = 0; i < 17; i++) r.created(job({ id: String(i) }));
  expect(report).toHaveBeenCalledTimes(16);
  await vi.advanceTimersByTimeAsync(500);
  read.mockRejectedValueOnce({ status: 404 }).mockImplementation(async (_, __, body) => {
    const id = (body as { arguments: { jobId: string } }).arguments.jobId;
    if (id === '0') throw { status: 404 };
    return { job: job({ id }) };
  });
  simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
  await vi.advanceTimersByTimeAsync(1499);
  expect(targets.mock.lastCall?.[0]).toHaveLength(16);
  expect(read).toHaveBeenCalledTimes(16);
  await vi.advanceTimersByTimeAsync(1);
  expect(read).toHaveBeenCalledTimes(17);
  await vi.advanceTimersByTimeAsync(89_999);
  expect(report).toHaveBeenCalledTimes(16);
  await vi.advanceTimersByTimeAsync(1);
  expect(report).toHaveBeenCalledTimes(17);
  expect(report.mock.lastCall?.[0].jobId).toBe('opengame/image/16');
  expect(targets.mock.lastCall?.[0].map((target: { id: string }) => target.id)).not.toContain('0');
  read.mockClear();
  hide();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(read).toHaveBeenCalledTimes(16);
  expect(read.mock.calls.some(([, , body]) => (body as { arguments: { jobId: string } }).arguments.jobId === '0')).toBe(false);
  unbind();
});

it('honors the document ID limit, warns once and resumes the queue only on a new registration', async () => {
  const r = lease.reporter;
  const unavailable = vi.fn();
  const targets = vi.fn();
  const unbind = r.bind({ targets, snapshot: vi.fn(), removed: vi.fn(), unavailable });
  for (let n = 0; n < 512; n++) {
    const id = String(n);
    r.created(job({ id }));
    await vi.advanceTimersByTimeAsync(500);
    r.beginPoll()!([{ ...saved, id }]);
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(report).toHaveBeenCalledTimes(1024);
  expect(unavailable).not.toHaveBeenCalled();
  r.created(job({ id: 'next' }));
  r.ready();
  expect(unavailable).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenCalledTimes(1024);
  vi.stubGlobal('odJobsV1', { report });
  r.ready();
  expect(targets.mock.lastCall?.[0]).toEqual([{ id: 'next', jobId: 'opengame/image/next' }]);
  expect(report).toHaveBeenCalledTimes(1025);
  unbind();
});

it('checks the stored identity again after a reconcile read completes', async () => {
  lease.release();
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'one' });
  lease = acquireMediaJobReporter()!;
  try {
    const pending = Promise.withResolvers<{ job: GenerationJob }>();
    read.mockReturnValueOnce(pending.promise);
    lease.reporter.created(job());
    await vi.advanceTimersByTimeAsync(500);
    simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
    expect(read).toHaveBeenCalledTimes(1);
    safeLocalStorage()!.removeItem(PRIVATE_SCOPE_STORAGE_KEY);
    pending.resolve({ job: saved });
    await vi.advanceTimersByTimeAsync(500);
    expect(report).toHaveBeenCalledTimes(1);
  } finally {
    setPrivateSwrIdentity(null);
  }
});

it.each(['return', 'reconcile'])('accepts a saved result one second after a transient %s 404', async source => {
  const r = lease.reporter;
  r.created(job());
  await vi.advanceTimersByTimeAsync(500);
  read.mockRejectedValueOnce({ status: 404 });
  const lookup = source === 'return' && r.resolveTarget('execution', new AbortController().signal);
  if (!lookup) simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
  await vi.advanceTimersByTimeAsync(1000);
  r.beginPoll()!([saved]);
  await vi.advanceTimersByTimeAsync(2500);
  if (lookup) expect(await lookup).toBe(true);
  expect(report.mock.calls.map(([value]) => value.state)).toEqual(['RUNNING', 'SUCCEEDED']);
  expect(read).toHaveBeenCalledTimes(1);
});
