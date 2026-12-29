type Frame = PerformanceEntry & {
  blockingDuration?: number;
  scripts?: { duration: number; sourceURL?: string }[];
};

function bundle(frame: Frame) {
  let longest = 0;
  let source = '';
  for (const script of frame.scripts ?? []) {
    if (script.duration > longest) {
      longest = script.duration;
      source = script.sourceURL ?? '';
    }
  }
  // Never report script URLs, file names, invokers or build hashes.
  const path = source.split(/[?#]/, 1)[0];
  return /\/assets\/(index|CanvasPage|canvas-core|vendor-react|vendor-xyflow|vendor-three-core|vendor-ui)-[\w-]{8}\.js$/.exec(path)?.[1] ?? 'other';
}

export function observeFrames(
  allowed: () => boolean,
  subscribe: (listener: () => void) => void,
  track: (event: string, properties: Record<string, unknown>) => void,
  Observer = globalThis.PerformanceObserver,
  sample = Math.random(),
  now = () => performance.now(),
) {
  if (sample >= 0.05 || !Observer) return;
  const type = ['long-animation-frame', 'longtask'].find(key => Observer.supportedEntryTypes?.includes(key));
  if (!type) return;
  let unsupported = false;
  let last = -Infinity;
  let observer: PerformanceObserver | undefined;
  function sync() {
    if (!allowed()) {
      observer?.disconnect();
      observer = undefined;
      return;
    }
    if (observer || unsupported) return;
    const since = now();
    let next: PerformanceObserver | undefined;
    const receive: PerformanceObserverCallback = list => {
      if (!observer || next !== observer || !allowed() || globalThis.document?.hidden) return;
      let worst: Frame | undefined;
      for (const entry of list.getEntries()) {
        if (!Number.isFinite(entry.startTime) || entry.startTime < since) continue;
        if (!Number.isFinite(entry.duration) || entry.duration < 50 || entry.startTime - last < 60_000) continue;
        if (!worst || entry.duration > worst.duration) worst = entry;
      }
      if (!worst) return;
      last = worst.startTime;
      const duration_ms = Math.min(60_000, Math.round(worst.duration));
      track('renderer_long_frame', type === 'longtask' ? { kind: 'longtask', duration_ms } : {
        kind: 'loaf', duration_ms, bundle: bundle(worst),
        blocking_ms: Math.min(duration_ms, Math.max(0, Math.round(worst.blockingDuration || 0))),
      });
    };
    try {
      next = new Observer(receive);
      // Never replay frames from before consent or from a previous grant.
      next.observe({ type });
      observer = next;
    } catch {
      // Some WebViews advertise an entry type but reject it at registration.
      unsupported = true;
      next?.disconnect();
    }
  }
  sync();
  if (!unsupported) subscribe(sync);
}
