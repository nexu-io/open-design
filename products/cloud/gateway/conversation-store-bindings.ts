import path from 'node:path';
import type { ConversationStores } from '../shared/contracts/agent-conversations.ts';

/** Conversation stores bound to workspace directories; a directory without them keeps its conversations on disk. */
const bound = new Map<string, ConversationStores>();

/**
 * Makes the conversations, Agent preferences and upload records of `directory` kept in `stores`; the cloud bridge
 * calls it before the directory is first used.
 */
export function setConversationStores(directory: string, stores: ConversationStores): void {
  bound.set(path.resolve(directory), stores);
}

/** The stores bound to `directory`, or undefined when it keeps its conversations on disk. */
export function boundConversationStores(directory: string): ConversationStores | undefined {
  return bound.get(path.resolve(directory));
}
