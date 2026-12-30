import type { SettledEvent, StreamUpdate } from '@powerformer-internal/pilot-sdk';
import type { SuperAgentChat } from '../../../shared/super-agent.ts';
import type { PilotEventSink } from './events.ts';

/** Where a turn that was already partly shown continues: its settled replies and the text of the reply in progress. */
export type PilotTranslatorResume = { replies: number; draft: string; thinking?: string; thinkingComplete?: boolean };

/** Pilot SDK 0.9.0 adds optional reasoning fields; intersect so typecheck passes with 0.8.3 and 0.9.0. */
type PilotDraftUpdate = Extract<StreamUpdate, { kind: 'draft' }> & {
  thinking?: string;
  thinkingComplete?: boolean;
};
type PilotAssistantEvent = Extract<SettledEvent, { type: 'assistant' }> & {
  thinking?: string;
};

/** The conversation message that shows a turn's reply number `index`. */
function pilotMessageId(turnKey: string, index: number): string {
  return `pilot:${turnKey}:${index}`;
}

export function resumePilotReply(chat: SuperAgentChat, turnKey: string, replies: number): PilotTranslatorResume {
  const replyId = pilotMessageId(turnKey, replies);
  const draft = chat.messages.find(message => message.id === replyId)?.text ?? '';
  const reasoning = chat.messages.find(message => message.id === 'reasoning:' + replyId);
  return { replies, draft, thinking: reasoning?.text, thinkingComplete: reasoning?.status === 'completed' };
}

/** Reconcile each assistant reply before the translator emits its tool calls. */
export function createPilotReply(sink: PilotEventSink, turnKey: string, resume?: PilotTranslatorResume) {
  let messageIndex = resume?.replies ?? 0;
  let messageId = pilotMessageId(turnKey, messageIndex);
  let draftText = resume?.draft ?? '';
  let draftEmitted = Boolean(draftText);
  let thinking = resume?.thinking ?? '';
  let thinkingComplete = resume?.thinkingComplete ?? false;

  // An SDK draft is a snapshot. A reconnect can repeat it or replace a failed attempt.
  const syncThinking = async (text: string, complete: boolean) => {
    if (text === thinking && complete === thinkingComplete) return;
    if (!text) {
      if (thinking) await sink({ type: 'reasoning.discard', messageId });
    } else if (complete) {
      await sink({ type: 'reasoning.complete', messageId, text });
    } else if (text.startsWith(thinking) && !thinkingComplete) {
      await sink({ type: 'reasoning.delta', messageId, delta: text.slice(thinking.length) });
    } else {
      await sink({ type: 'reasoning.delta', messageId, delta: text, replace: true });
    }
    thinking = text;
    thinkingComplete = complete && Boolean(text);
  };
  /**
   * Pilot sends a reset draft after reconnecting or discarding an attempt; the next draft is the reply's full
   * text again and replaces what is shown instead of extending it.
   */
  let replaceNext = false;

  const nextMessage = () => {
    messageIndex += 1;
    messageId = pilotMessageId(turnKey, messageIndex);
    draftText = '';
    draftEmitted = false;
    thinking = '';
    thinkingComplete = false;
    replaceNext = false;
  };

  const applyDraft = async (update: PilotDraftUpdate) => {
    // A synthetic reconnect reset does not carry a reasoning snapshot.
    if (update.thinking !== undefined) {
      await syncThinking(update.thinking, Boolean(update.thinkingComplete || update.tools.length));
    }
    const { text, reset } = update;
    // Nothing shown yet: the reset changes nothing and the reply streams as usual.
    if (reset && draftText) replaceNext = true;
    if (text && (replaceNext || text !== draftText)) {
      // Drafts replace the previous text. Usually the new text extends it, which streams as a delta.
      if (!replaceNext && text.startsWith(draftText)) {
        await sink({ type: 'message.delta', messageId, delta: text.slice(draftText.length) });
      } else {
        await sink({ type: 'message.complete', messageId, text });
      }
      draftText = text;
      draftEmitted = true;
      replaceNext = false;
    }
  };

  const settle = async (event: PilotAssistantEvent) => {
    // A short generation can settle between two progress snapshots.
    await syncThinking(event.thinking ?? '', true);
    const text = event.text || draftText;
    const phase = event.calls.length > 0 ? 'commentary' : undefined;
    if (text.trim()) {
      await sink({
        type: 'message.complete',
        messageId,
        text,
        ...(phase ? { phase } : {}),
      });
    }
    nextMessage();
  };

  const discard = async () => {
    await syncThinking('', false);
    if (draftEmitted) {
      await sink({ type: 'message.discard', messageId });
      draftEmitted = false;
    }
    draftText = '';
    replaceNext = true;
  };

  return { replies: () => messageIndex, applyDraft, settle, discard };
}
