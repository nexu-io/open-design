import { isCloud, isCloudGuest, cloudSignal } from './cloud.ts';
import { workflowJob, type JobRow } from './cloudJobs.ts';
import { isPageVisible, subscribePageVisibility } from '../utils/pageVisibility.ts';
import { getHost } from '../host.ts';
import { connectJobEvents, notifyJobProgress } from './job-poll.ts';
import { EventSourceParserStream } from 'eventsource-parser/stream';
import { apiFetch, apiUrl, canOpenEvents, isApiMounted, watchApiSession } from './transport.ts';
import type { AppEvent, WorkflowJob } from '@shared/types';

type ApiEvents = EventTarget & Pick<EventSource, 'readyState' | 'close'>;

export function openApiEvents(projectId?: string | null): ApiEvents {
  if (!canOpenEvents() || isCloudGuest()) {
    return Object.assign(new EventTarget(), { readyState: EventSource.CLOSED, close() {} });
  }
  const cloud = isCloud();
  const base = cloud ? '/generation/events' : '/events';
  const path = projectId ? `${base}?projectId=${encodeURIComponent(projectId)}` : base;
  if (!cloud && !isApiMounted()) return new EventSource(apiUrl(path));

  // Native EventSource cannot use the shell's fetch or surface an HTTP status.
  const controller = new AbortController();
  const workspace = cloudSignal();
  const signal = workspace ? AbortSignal.any([workspace, controller.signal]) : controller.signal;
  const source = Object.assign(new EventTarget(), {
    readyState: EventSource.CONNECTING as number,
    close() {
      source.readyState = EventSource.CLOSED;
      controller.abort();
    },
  });

  async function readStream() {
    const response = await apiFetch(path, {
      headers: { Accept: 'text/event-stream' }, cache: 'no-store', signal,
    });
    if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
      await response.body?.cancel();
      return;
    }
    if (signal.aborted) return;
    source.readyState = EventSource.OPEN;
    if (workspace) source.dispatchEvent(new MessageEvent('connected', { data: JSON.stringify({ type: 'connected' }) }));
    await response.body
      .pipeThrough(new TextDecoderStream())
      .pipeThrough(new EventSourceParserStream())
      .pipeTo(new WritableStream({
        write({ event, data }) {
          if (!signal.aborted) source.dispatchEvent(new MessageEvent(event || 'message', { data }));
        },
      }), { signal });
  }

  // EOF and network failures use the same reconnect policy. Closing a stream
  // during an account change or unmount must never schedule another attempt.
  const disconnected = () => {
    if (!signal.aborted) source.dispatchEvent(new Event('error'));
  };
  void readStream().then(disconnected, disconnected);
  return source;
}

export function subscribeEvents(
  onEvent: (event: AppEvent) => void,
  projectId?: string | null,
  options?: { pauseWhenHidden?: boolean },
): () => void {
  if (typeof EventSource === 'undefined' || isCloudGuest()) return () => {};
  let source: ReturnType<typeof openApiEvents> | null = null;
  let closed = false;
  let reconnectTimer: number | null = null;
  let failures = 0;
  let gracefulReconnectPending = false;
  let releaseJobs: (() => void) | undefined;

  const connect = () => {
    if (closed || source || (options?.pauseWhenHidden && !isPageVisible())) return;
    source = openApiEvents(projectId);

    const current = source;
    const handleRaw = (raw: string) => {
      if (closed || current !== source) return;
      try {
        const parsed = JSON.parse(raw) as AppEvent;
        if (parsed && parsed.type) {
          failures = 0;
          if (parsed.type === 'connected') {
            if (projectId) releaseJobs ??= connectJobEvents(projectId);
            if (gracefulReconnectPending) {
              gracefulReconnectPending = false;
              parsed.payload = { ...parsed.payload, graceful: true };
            }
          }
          if (parsed.type === 'job:progress' && parsed.payload?.job) {
            if (isCloud()) parsed.payload.job = workflowJob(parsed.payload.job as JobRow);
            notifyJobProgress(parsed.payload.job as WorkflowJob);
          }
          onEvent(parsed);
        }
      } catch {
        // ignore malformed heartbeat/non-JSON frames
      }
    };

    const eventTypes: (AppEvent['type'] | 'message')[] = [
      'message',
      'connected',
      'account:updated',
      'project:updated',
      'studio:open',
      'canvas:updated',
      'assets:updated',
      'node:updated',
      'job:progress',
      'agent:delta',
      'agent:thinking',
      'agent:confirm',
      'agent:tool',
      'agent:done',
      'agent:error',
      'agent:session',
    ];

    for (const type of eventTypes) {
      source.addEventListener(type, (evt) => {
        if (evt instanceof MessageEvent) {
          handleRaw(evt.data);
        }
      });
    }

    // Handle server-initiated session refresh (`event: reconnect`) cleanly without
    // error backoff or redundant full-canvas re-hydration every 60 seconds.
    source.addEventListener('reconnect', (evt) => {
      if (closed || current !== source) return;
      let retryMs = 1000;
      if (evt instanceof MessageEvent && typeof evt.data === 'string') {
        try {
          const parsed = JSON.parse(evt.data) as { retryMs?: unknown };
          if (typeof parsed.retryMs === 'number' && Number.isFinite(parsed.retryMs)) {
            retryMs = Math.max(250, Math.min(10_000, Math.round(parsed.retryMs)));
          }
        } catch {
          // keep default retryMs
        }
      }
      gracefulReconnectPending = true;
      failures = 0;
      disconnect();
      if (!closed && reconnectTimer === null) {
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          connect();
        }, retryMs);
      }
    });

    source.addEventListener('error', () => {
      if (closed || current !== source) return;
      gracefulReconnectPending = false;
      disconnect();
      if (!closed && reconnectTimer === null) {
        let delay = 2500;
        if (isCloud() || isApiMounted() || getHost().surface === 'desktop') {
          // Add jitter even at the cap so tabs do not resynchronize.
          const ceiling = Math.min(30_000, delay * 1.25 * 2 ** failures);
          delay = Math.round(ceiling * (0.8 + Math.random() * 0.2));
          failures++;
        }
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          connect();
        }, delay);
      }
    });
  };

  const disconnect = () => {
    releaseJobs?.();
    releaseJobs = undefined;
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    source?.close();
    source = null;
  };

  // An HTTP/1 event stream per background tab can exhaust the browser's
  // connections, queueing the very requests that launch an adaptation.
  const onVisibility = () => {
    if (!isPageVisible()) {
      gracefulReconnectPending = false;
      disconnect();
    } else if (reconnectTimer === null) {
      connect();
    }
  };
  const reconnect = () => {
    gracefulReconnectPending = false;
    disconnect();
    failures = 0;
    connect();
  };
  const workspace = cloudSignal();
  const unwatch = watchApiSession((event) => {
    if (workspace?.aborted || event === 'dispose') return cleanup();
    reconnect();
  });
  if (!unwatch) return () => {};
  function cleanup() {
    if (closed) return;
    closed = true;
    workspace?.removeEventListener('abort', cleanup);
    unwatch?.();
    disconnect();
    stopVisibility?.();
    window.removeEventListener('opentv:service-recovered', reconnect);
    window.removeEventListener('pagehide', cleanup);
  }
  workspace?.addEventListener('abort', cleanup, { once: true });
  // A cancelled beforeunload must keep the current editor subscribed.
  const stopVisibility = options?.pauseWhenHidden ? subscribePageVisibility(onVisibility) : undefined;
  if (!isApiMounted()) window.addEventListener('opentv:service-recovered', reconnect);
  window.addEventListener('pagehide', cleanup);

  connect();
  return cleanup;
}
