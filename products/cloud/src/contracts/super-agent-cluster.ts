import type { StoredChat } from './agent-conversations.ts';

export interface SuperAgentClusterOwner {
  workspaceId: string;
  userId: string;
}

/**
 * A live SSE stream update published by the replica holding a running turn (`event: 'chat' | 'chat-patch'`).
 * Other replicas apply it to their local mirror and push incremental updates to their connected browsers,
 * keeping a single Pilot event stream across all replicas (OPEND-6159).
 */
export interface SuperAgentStreamPacket {
  senderId: string;
  holdToken: string;
  eventId: string;
  event: 'chat' | 'chat-patch';
  data: string;
}

export type SuperAgentControlCommand =
  | { kind: 'stop'; skipAutoDequeue?: boolean; userCancelled?: boolean }
  | { kind: 'approve'; approvalId: string; accepted: boolean; alwaysAllow: boolean }
  | { kind: 'switch-model'; model: string; requestId?: string }
  | { kind: 'remove' }
  | { kind: 'sync-snapshot' };

export type SuperAgentControlRequestCommand = Exclude<SuperAgentControlCommand, { kind: 'sync-snapshot' }>;

export type SuperAgentControlResult =
  | { ok: true; chat?: StoredChat }
  | { ok: false; message: string; status?: number; code?: string };

/**
 * Per-(workspace, user) cross-replica coordination for Super Agent conversations:
 * - live token-by-token SSE fan-out from the turn holder to non-holder replicas,
 * - request/ack control routing (`stop`, `approve`, `remove`, stream snapshot resync),
 * - server-only `sessionKey` storage for queued messages so any replica that finishes a turn can drain messages
 *   queued via another replica without exposing session hashes to the browser.
 */
export interface SuperAgentOwnerCluster {
  readonly instanceId: string;
  publishStream(chatId: string, packet: Omit<SuperAgentStreamPacket, 'senderId'>): Promise<void>;
  subscribeStream(chatId: string, onPacket: (packet: SuperAgentStreamPacket) => void): Promise<() => Promise<void>>;
  handleChatControl(
    chatId: string,
    handler: (command: SuperAgentControlCommand) => Promise<SuperAgentControlResult | null>,
  ): Promise<() => Promise<void>>;
  requestChatControl(
    chatId: string,
    command: SuperAgentControlRequestCommand,
    timeoutMs?: number,
  ): Promise<SuperAgentControlResult | null>;
  requestStreamSync(chatId: string): Promise<void>;
  /**
   * Calls `listener` when this replica's stream subscriptions are live again after a disconnect. Packets
   * published meanwhile were lost, so subscribers must read what they missed. Returns the unregister function.
   */
  onStreamReconnect(listener: () => void): () => void;
  saveQueuedSession(chatId: string, queueId: string, sessionKey: string): Promise<void>;
  readQueuedSession(chatId: string, queueId: string): Promise<string | null>;
  deleteQueuedSession(chatId: string, queueId: string): Promise<void>;
  clearQueuedSessions(chatId: string): Promise<void>;
  publishTurnDetached(chatId: string): Promise<void>;
}

/** Process-wide cross-replica coordinator shared by the cloud bridge. */
export interface SuperAgentCluster {
  readonly instanceId: string;
  forOwner(owner: SuperAgentClusterOwner): SuperAgentOwnerCluster;
  publishSessionRevoked(sessionKey: string): Promise<void>;
  subscribeSessionRevoked(onRevoke: (sessionKey: string) => void): Promise<() => Promise<void>>;
  publishTurnDetached(owner: SuperAgentClusterOwner, chatId: string): Promise<void>;
  subscribeTurnDetached(onDetached: (owner: SuperAgentClusterOwner, chatId: string) => void): Promise<() => Promise<void>>;
  close(): Promise<void>;
}
