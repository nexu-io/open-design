/**
 * The conversation event stream (OPEND-6160).
 *
 * A subscriber first receives the whole conversation (`chat` event). While a turn runs, the server then sends
 * only what changed since its previous event (`chat-patch`): changed top-level fields and the changed or added
 * messages, so an event's size follows the reply being written, not the length of the conversation. Each event
 * carries an SSE ID; a patch names the ID it applies to, and a subscriber that holds another state reconnects
 * for a whole conversation. Removed or reordered messages are always sent as a whole conversation.
 */
import type { SuperAgentChat, SuperAgentMessage } from './super-agent.ts';

export type SuperAgentChatPatch = {
  /** The SSE event ID of the state this patch applies to. */
  base: string;
  /** Top-level fields that changed, with their new values. */
  set: Record<string, unknown>;
  /** Top-level fields that are gone. */
  unset: string[];
  /** How many messages the conversation has after the patch. */
  messageCount: number;
  /** Messages that changed or were added, by position. */
  messages: { index: number; message: SuperAgentMessage }[];
};

/** What the server last sent for a conversation: each top-level field and each message as JSON. */
export type ChatStreamState = {
  eventId: string;
  fields: Map<string, string>;
  messageIds: string[];
  messages: string[];
};

export type ChatStreamEvent = { event: 'chat' | 'chat-patch'; data: string };

function streamState(chat: SuperAgentChat, eventId: string): ChatStreamState {
  const fields = new Map<string, string>();
  for (const [key, value] of Object.entries(chat)) {
    if (key === 'messages') continue;
    const json = JSON.stringify(value);
    if (json !== undefined) fields.set(key, json);
  }
  return {
    eventId,
    fields,
    messageIds: chat.messages.map(message => message.id),
    messages: chat.messages.map(message => JSON.stringify(message)),
  };
}

/**
 * The event that brings a subscriber from `previous` to `chat`, and the state to keep for the next one. Without
 * a previous state, or when messages were removed or reordered, the event is the whole conversation.
 */
export function chatStreamUpdate(
  previous: ChatStreamState | undefined,
  chat: SuperAgentChat,
  eventId: string,
): { state: ChatStreamState; update: ChatStreamEvent } {
  const state = streamState(chat, eventId);
  const whole: ChatStreamEvent = { event: 'chat', data: JSON.stringify(chat) };
  if (!previous || previous.messageIds.length > state.messageIds.length
    || previous.messageIds.some((id, index) => state.messageIds[index] !== id)) {
    return { state, update: whole };
  }
  const set: Record<string, unknown> = {};
  for (const [key, json] of state.fields) {
    if (previous.fields.get(key) !== json) set[key] = (chat as Record<string, unknown>)[key];
  }
  const unset = [...previous.fields.keys()].filter(key => !state.fields.has(key));
  const messages: SuperAgentChatPatch['messages'] = [];
  state.messages.forEach((json, index) => {
    if (previous.messages[index] !== json) messages.push({ index, message: chat.messages[index] });
  });
  const patch: SuperAgentChatPatch = { base: previous.eventId, set, unset, messageCount: state.messages.length, messages };
  const data = JSON.stringify(patch);
  return { state, update: data.length < whole.data.length ? { event: 'chat-patch', data } : whole };
}

/** The whole conversation exactly as `state` recorded it, for a subscriber joining between events. */
export function chatStreamSnapshot(state: ChatStreamState): string {
  const fields = [...state.fields].map(([key, json]) => `${JSON.stringify(key)}:${json}`);
  fields.push(`"messages":[${state.messages.join(',')}]`);
  return `{${fields.join(',')}}`;
}

/** Applies a patch to the conversation it was made for; `null` when the conversation does not fit it. */
export function applyChatPatch(current: SuperAgentChat, patch: SuperAgentChatPatch): SuperAgentChat | null {
  const changed = new Map(patch.messages.map(item => [item.index, item.message]));
  const messages: SuperAgentMessage[] = [];
  for (let index = 0; index < patch.messageCount; index += 1) {
    const message = changed.get(index) ?? current.messages[index];
    if (!message) return null;
    messages.push(message);
  }
  const next = { ...current, ...patch.set, messages } as Record<string, unknown>;
  for (const key of patch.unset) delete next[key];
  return next as SuperAgentChat;
}
