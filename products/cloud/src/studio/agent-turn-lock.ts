import { CloudError, isCloudError } from '../contracts/errors.ts';
import type { ActiveProjectAgentTurn } from '../services/agent-turns.ts';
import { PROJECT_AGENT_ACTIVE_MESSAGE, PROJECT_AGENT_ACTIVE_RENAME_MESSAGE } from '../../shared/phase1-motion-write-tools.ts';

// Re-exported from the shared soft-lock contract so the local server bridge and this cloud path
// cannot drift on copy.
export { PROJECT_AGENT_ACTIVE_MESSAGE, PROJECT_AGENT_ACTIVE_RENAME_MESSAGE };

export const AGENT_TURN_CHECK_UNAVAILABLE_MESSAGE =
  'Could not verify active agent turn status; please retry.';

/** Looks up the active Super Agent turn for one project; may reject when the lookup itself fails. */
export type ActiveAgentTurnResolver = (projectId: string) => Promise<ActiveProjectAgentTurn | null>;

/**
 * Write guards fail closed (OPEND-6424). A database timeout, migration mismatch or query permission
 * failure means the lock state is unknown, so the write must not proceed and silently overwrite the
 * project while a Super Agent turn may still own it. Read-only status projections stay fail-open.
 */
export function agentTurnCheckUnavailableError(cause?: unknown): CloudError {
  return new CloudError('AGENT_TURN_CHECK_UNAVAILABLE', AGENT_TURN_CHECK_UNAVAILABLE_MESSAGE, {
    status: 503,
    applied: false,
    retryable: true,
    cause,
  });
}

export function projectAgentActiveError(
  activeAgentTurn: ActiveProjectAgentTurn,
  message: string = PROJECT_AGENT_ACTIVE_MESSAGE,
): CloudError {
  return new CloudError('PROJECT_AGENT_ACTIVE', message, {
    status: 409,
    applied: false,
    details: { activeAgentTurn },
  });
}

/**
 * Resolves the active turn before a write. Resolver failures become a retryable 503 instead of
 * silently unlocking the project; a structured `CloudError` from the resolver is already closed.
 */
export async function resolveActiveAgentTurnForWrite(
  resolve: ActiveAgentTurnResolver | undefined,
  projectId: string,
): Promise<ActiveProjectAgentTurn | null> {
  if (!resolve || !projectId) return null;
  try {
    return await resolve(projectId);
  } catch (error) {
    if (isCloudError(error)) throw error;
    throw agentTurnCheckUnavailableError(error);
  }
}

/** Rejects a write while a Super Agent turn owns the project, failing closed when unverifiable. */
export async function assertNoActiveMotionAgentTurn(
  resolve: ActiveAgentTurnResolver | undefined,
  projectId: string,
  message?: string,
): Promise<void> {
  const activeAgentTurn = await resolveActiveAgentTurnForWrite(resolve, projectId);
  if (activeAgentTurn) throw projectAgentActiveError(activeAgentTurn, message);
}
