import { classifyTrackingError } from '../../../packages/opentv-shared/tracking-config.ts';
import { extractRequestTrackingContext, type OpenTvTracker } from './tracking.ts';

// One result per attempted operation. Never inspect host names, transport
// configs, agent IDs or probe output. Undefined means no connection attempted.
export async function observeConnection<T>(
  tracker: OpenTvTracker, request: Request | undefined,
  action: 'inspect' | 'mcp_setup' | 'mcp_check' | 'mcp_sync' | 'auto_connect' | undefined,
  run: () => Promise<T>, succeeded: (result: T) => boolean | undefined,
): Promise<T> {
  if (!action) return run();
  const start = performance.now();
  const record = (ok: boolean | undefined, error?: unknown) => {
    if (ok === undefined) return;
    const ctx = request ? extractRequestTrackingContext(request) : { surface: 'server' as const };
    if ('dnt' in ctx && ctx.dnt) return;
    tracker.capture('agent_connect_finished', {
      action, outcome: ok ? 'success' : 'failure', duration_ms: Math.round(performance.now() - start),
      ...(!ok && { error_category: error ? classifyTrackingError(error) : 'unknown' }),
    }, ctx);
  };
  return run().then(result => {
    record(succeeded(result));
    return result;
  }, error => {
    record(false, error);
    throw error;
  });
}
