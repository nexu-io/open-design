import type { SuperAgentPilotFailure } from '../../../shared/super-agent.ts';

export type PilotTurnFailure = {
  state: 'failed';
  error: string;
  pilotFailure?: SuperAgentPilotFailure;
  /** Internal only. Several Pilot reasons share the same user-facing message. */
  terminalCode?: 'TIMEOUT' | 'QUEUE_TIMEOUT' | 'TURN_LOST' | 'INTERRUPTED' | 'NETWORK_ERROR' | 'EMPTY_LENGTH_CAPPED_TURN' | 'WRITE_TRUNCATED_EMPTY_TURN';
};

/** Keeps the raw Pilot/session failure reason off enumerable fields compared by deepStrictEqual tests. */
const pilotFailureReasons = new WeakMap<PilotTurnFailure, string>();

/** Records the raw Pilot failure reason against an immutable failure outcome without exposing it as an enumerable key. */
export function withPilotFailureReason(failure: PilotTurnFailure, code?: string | null): PilotTurnFailure {
  const reason = code?.trim();
  if (reason) pilotFailureReasons.set(failure, reason);
  return failure;
}

/** Reads the raw Pilot failure reason attached to a failed turn outcome, if present. */
export function pilotFailureReason(outcome: { state: string } | undefined): string | undefined {
  return outcome?.state === 'failed' ? pilotFailureReasons.get(outcome as PilotTurnFailure) : undefined;
}
