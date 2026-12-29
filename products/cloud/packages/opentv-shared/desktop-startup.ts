// These reads touch only local data. In particular, a single canvas read can
// consult the media catalog, whereas opening the project reads stored JSON.
const local = new Set(['/health', '/projects', '/settings', '/providers', '/tracking/config', '/events', '/update-readiness']);

export function localStartupRead(route: string) {
  return local.has(route) || /^\/projects\/[^/]+(?:\/assets(?:\/(?:file|thumb))?)?$/.test(route);
}

// Stop waiting for just this request. The shared handshake must stay live.
export async function waitForProxyOrAbort(pending: Promise<void>, signal?: AbortSignal | null) {
  if (!signal) return pending;
  if (signal.aborted) return;
  let cancel!: () => void;
  const aborted = new Promise<void>(resolve => { cancel = resolve; });
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await Promise.race([pending, aborted]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}
