import { getHeapStatistics, type HeapInfo } from 'node:v8';
import type { OpenTvTracker } from './tracking.ts';
import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';
import { refreshToolPath } from './executables.ts';
import type { DiagnosticsRecorder } from './diagnostics.ts';

export function parentGone(raw: string | undefined, probe = process.kill): boolean {
  const pid = Number(raw);
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    probe(pid, 0);
    return false;
  } catch (error) {
    // EPERM still means the parent exists.
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

// Install before awaiting startup. The parent can disappear before listen().
export function watchDesktopParent(close: () => Promise<void>, refresh?: () => void) {
  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    // With no supervisor left, a stuck connection cannot keep the orphan alive.
    setTimeout(() => process.exit(1), 5_000).unref();
    void close().then(() => process.exit(0), () => process.exit(1));
  };
  if (process.connected) {
    process.on('message', message => {
      if (closing) return;
      if (message === 'opentv:shutdown') shutdown();
      if (message === 'opentv:refresh-projects') refresh?.();
      if (message === 'opentv:rss' && process.connected) {
        process.send?.({ type: 'opentv:rss', rss: process.memoryUsage.rss() }, error => { if (error) shutdown(); });
      }
    });
    process.once('disconnect', shutdown);
  }
  const env = process.env;
  const pid = env.OPENTV_PARENT_PID;
  if (pid) {
    const check = () => {
      if (parentGone(pid)) shutdown();
      // Cached agent snapshots can bypass executable lookup entirely. Reuse
      // the parent heartbeat for the local Windows registry reader only.
      else if (!closing) refreshToolPath(env);
    };
    setInterval(check, 3_000).unref();
    check();
  }
  return shutdown;
}

export function monitorDesktopStalls(
  recorder: DiagnosticsRecorder,
  histogram: Pick<IntervalHistogram, 'enable' | 'disable' | 'reset' | 'max'> = monitorEventLoopDelay({ resolution: 100 }),
) {
  let started = Date.now();
  histogram.enable();
  const timer = setInterval(() => {
    const durationMs = Math.round(histogram.max / 1e6);
    const ts = new Date(started).toISOString();
    started = Date.now();
    histogram.reset();
    if (durationMs <= 2_000) return;
    console.warn('[opentv-sidecar] event loop blocked (ms)', durationMs);
    recorder.record({ ts, scope: 'server_error', code: 'event_loop_stall', durationMs, errorCategory: 'timeout' });
  }, 30_000);
  timer.unref();
  return () => {
    clearInterval(timer);
    histogram.disable();
  };
}

export function monitorHeap(
  tracker: Pick<OpenTvTracker, 'capture' | 'isActive'>, sample = Math.random(),
  read: () => Pick<HeapInfo, 'used_heap_size' | 'heap_size_limit'> = getHeapStatistics,
) {
  if (sample >= 0.05) return () => {};
  const timer = setInterval(() => {
    if (!tracker.isActive()) return;
    const { used_heap_size, heap_size_limit } = read();
    tracker.capture('daemon-health', {
      heap_used_bytes: used_heap_size, heap_limit_bytes: heap_size_limit,
      heap_usage_pct: Math.round(100 * used_heap_size / heap_size_limit),
    }, { surface: 'desktop' });
  }, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
