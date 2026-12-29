interface FrameHost {
  document: EventTarget & { hidden: boolean };
  requestAnimationFrame(callback: FrameRequestCallback): number;
  cancelAnimationFrame(id: number): void;
}

// Install once per sampled renderer when the standalone tracking chunk loads.
export function sampleFps(
  allowed: () => boolean, subscribe: (sync: () => void) => void,
  emit: (event: string, props: { fps: number }) => void,
  sample = Math.random(), host: FrameHost = window,
) {
  if (sample >= 0.05 || !host.requestAnimationFrame) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: number | undefined;
  const visible = () => !host.document.hidden && allowed();
  function sync() {
    if (!visible()) {
      clearTimeout(timer);
      if (pending !== undefined) host.cancelAnimationFrame(pending);
      timer = pending = undefined;
    } else if (timer === undefined && pending === undefined) {
      timer = setTimeout(measure, 60_000);
    }
  }
  function measure() {
    timer = undefined;
    if (!visible()) return;
    let start: number | undefined;
    let frames = 0;
    function frame(now: number) {
      pending = undefined;
      if (!visible()) return;
      start ??= now;
      const elapsed = now - start;
      if (elapsed < 2000) {
        frames++;
        pending = host.requestAnimationFrame(frame);
      } else {
        // Drop suspended windows. Wait a full minute after each observation.
        if (elapsed < 5000) emit('desktop_fps_sample', { fps: Math.round(frames * 1000 / elapsed) });
        sync();
      }
    }
    pending = host.requestAnimationFrame(frame);
  }
  subscribe(sync);
  host.document.addEventListener('visibilitychange', sync);
  sync();
}
