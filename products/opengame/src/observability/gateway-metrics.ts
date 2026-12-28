import type { BinaryOutcome, PilotRequestOp, PilotSseOutcome } from './metrics.ts';

export type { PilotSseOutcome };

/**
 * Metric hooks for gateway code shared by the cloud API and the packaged local runtime.
 *
 * The gateway records through these functions instead of importing `metrics.ts`, so a packaged
 * server imports without npm dependencies (prom-client loads only where metrics are served).
 * `metrics.ts` installs the Prometheus recorder when it loads; the cloud API and workers load it
 * at startup. Until then, as in the local runtime, which serves no `/metrics`, recording is a no-op.
 */
interface GatewayMetricsRecorder {
  recordPilotRequest(op: PilotRequestOp | string, outcome: BinaryOutcome): void;
  recordSuperAgentTurn(studio: string, result: string | undefined): void;
  trackPilotSseStream(): (outcome: PilotSseOutcome) => void;
}

let recorder: GatewayMetricsRecorder | undefined;

export function installGatewayMetrics(next: GatewayMetricsRecorder): void {
  recorder = next;
}

export function recordPilotRequest(op: PilotRequestOp | string, outcome: BinaryOutcome): void {
  recorder?.recordPilotRequest(op, outcome);
}

export async function observePilotRequest<T>(op: PilotRequestOp, fn: () => Promise<T>): Promise<T> {
  try {
    const result = await fn();
    recordPilotRequest(op, 'ok');
    return result;
  } catch (error) {
    recordPilotRequest(op, 'error');
    throw error;
  }
}

export function recordSuperAgentTurn(studio: string, result: string | undefined): void {
  recorder?.recordSuperAgentTurn(studio, result);
}

export function trackPilotSseStream(): (outcome: PilotSseOutcome) => void {
  return recorder?.trackPilotSseStream() ?? (() => {});
}
