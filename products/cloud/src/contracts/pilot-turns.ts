import type { AmrPilotGrant } from '../auth/amr-pilot-auth.ts';

/** How long a process's hold on a running conversation turn lasts without a heartbeat. */
export const PILOT_TURN_HOLD_TTL_MS = 45_000;

/**
 * A cloud turn's Pilot grant, kept from before the input is sent until the turn ends (OPEND-6259), so a process
 * that picks the turn up keeps the grant Pilot holds alive instead of issuing one Pilot does not use.
 * Kept apart from the conversation, which is sent to the browser.
 */
export interface StoredPilotGrant {
  /** The Pilot input request ID of the turn the grant was issued for. */
  requestId: string;
  /** The hash of the session token of the person who started the turn. */
  sessionKey: string;
  grant: AmrPilotGrant;
  savedAt: number;
}

/** Returns the record when it has every field a stored grant needs, otherwise null. */
export function parseStoredPilotGrant(value: unknown): StoredPilotGrant | null {
  const stored = value as Partial<StoredPilotGrant> | null;
  const grant = stored?.grant;
  if (
    typeof stored?.requestId !== 'string' || typeof stored.sessionKey !== 'string' || typeof stored.savedAt !== 'number'
    || !grant || typeof grant.id !== 'string' || typeof grant.token !== 'string'
    || typeof grant.actor !== 'string' || typeof grant.workspace !== 'string' || typeof grant.expires !== 'string'
  ) return null;
  return stored as StoredPilotGrant;
}

/**
 * Which process runs each of one person's conversation turns, and the Pilot grant each cloud turn holds
 * (OPEND-6399). The desktop keeps both on disk; the cloud keeps them in PostgreSQL so any replica sees them.
 */
export interface PilotTurnStore {
  /**
   * Takes or renews this process's hold on the conversation's turn. False when another process (or another fenced
   * turn lease) holds it and its last heartbeat is within `PILOT_TURN_HOLD_TTL_MS`.
   */
  hold(chatId: string, token?: string): Promise<boolean>;
  /** Gives up this process's hold (matching `token` when given); a hold another holder has taken is left alone. */
  release(chatId: string, token?: string): Promise<void>;
  /** True while another process (or another fenced turn lease when `token` is given) holds the conversation's turn. */
  heldElsewhere(chatId: string, token?: string): Promise<boolean>;
  /**
   * The conversation's stored grant, or null when none is kept. Throws `PILOT_GRANT_UNREADABLE` when a grant is
   * kept but cannot be opened here (sealed with another key), so a caller leaves it alone instead of replacing it.
   */
  readGrant(chatId: string): Promise<StoredPilotGrant | null>;
  /** Keeps the grant while this turn hold is active; false, and nothing kept, when another holder holds it. */
  saveGrant(chatId: string, stored: StoredPilotGrant, token?: string): Promise<boolean>;
  /** Removes the conversation's grant if it is still this one; a later turn may have saved its own. */
  removeGrant(chatId: string, grantId: string): Promise<void>;
  /** The conversations with a saved grant. */
  listGrants(): Promise<string[]>;
}

export interface PilotTurnOwner {
  workspaceId: string;
  userId: string;
}

/** Every person's turn store, for the cloud bridge. */
export interface PilotTurnStores {
  forOwner(owner: PilotTurnOwner): PilotTurnStore;
  /** The people with a saved grant whose turn no process holds: a turn left by a restart or an unreachable Pilot. */
  listDetached(): Promise<PilotTurnOwner[]>;
}
