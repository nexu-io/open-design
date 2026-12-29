import { loopbackFetch } from './loopback-fetch.ts';
import { faultSummary, type sidecarFaults } from '../../../packages/opentv-shared/desktop-fault.ts';
import type { DiagnosticEvent } from './diagnostics.ts';

function send(message: unknown, done = () => {}) {
  if (process.env.OPENTV_DESKTOP_APP !== '1' || !process.connected || !process.send) return done();
  try { process.send(message, done); } catch { done(); }
}

export function desktopPolicy(config: import('../../../packages/opentv-shared/runtime-config.ts').RuntimeConfig) {
  send({ type: 'opentv:runtime-config', config });
}

export function desktopConsentChanged() {
  send('opentv:consent-changed');
}

export function desktopFailure(event: DiagnosticEvent) {
  const stallMs = event.scope === 'server_error' && event.code === 'event_loop_stall' ? event.durationMs : undefined;
  const stallSince = stallMs === undefined ? undefined : Date.parse(event.ts);
  send({ type: 'diagnostic', scope: event.scope, category: event.errorCategory, status: event.status, stallMs, stallSince });
}

export function desktopFault(reason: typeof sidecarFaults[number], error: unknown) {
  // A startup failure is followed by process.exit(). Give the IPC pipe time
  // to flush, but never let an unresponsive parent prevent termination.
  return new Promise<void>(resolve => {
    const timeout = setTimeout(resolve, 200);
    send({ type: 'fault', reason, fault: faultSummary(error) }, () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}

export function monitorDesktopFaults() {
  if (process.env.OPENTV_DESKTOP_APP !== '1' || !process.connected) return;
  // Node's default throw mode also reports unhandled rejections here. Preserve
  // its fatal exit semantics and let the parent detect abrupt native exits.
  process.on('uncaughtExceptionMonitor', (error, origin) =>
    desktopFault(origin === 'unhandledRejection' ? 'unhandled_rejection' : 'uncaught_exception', error));
}

export async function desktopRequest(port: number, message: unknown, apiToken?: string) {
  const request = message as { type?: string; id?: string; client?: unknown };
  if (request?.type !== 'diagnostics' || typeof request.id !== 'string') return;
  try {
    // Only the bound port comes from the server handle. A renderer cannot
    // choose the host, path or redirect destination of this internal POST.
    const response = await loopbackFetch('http://127.0.0.1:' + port + '/api/diagnostics/export', {
      redirect: 'error', signal: AbortSignal.timeout(3000),
      method: 'POST', headers: { ...(apiToken && { 'X-OpenTV-Token': apiToken }), 'Content-Type': 'application/json' },
      body: JSON.stringify({ client: request.client }),
    });
    if (response.ok) {
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length <= 2 * 1024 * 1024) {
        send({ type: 'archive', id: request.id, data: bytes.toString('base64') });
        return;
      }
    }
  } catch { /* The shell can still export its own evidence. */ }
  send({ type: 'archive', id: request.id });
}
