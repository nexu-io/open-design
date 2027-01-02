// @vitest-environment happy-dom
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { ChatSubmission } from '../../../shared/chat-submission';
import { captureChatSubmission } from '../motion/chatOwner';
import { AcceptedChatOutsideScope } from '../utils/chatResponseScope';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { chatHydration } from '../motion/chatHydrationTestHarness';
import {
  approveSuperAgentAction, clearSuperAgentCache, enqueueSuperAgentMessage, peekCachedSuperAgentChat,
  sendSuperAgentQueuedMessageNow, startSuperAgentTurn, updateSuperAgentChat, updateSuperAgentQueuedMessage,
} from './superAgentClient';

const id = 'existing-chat';
const input = { requestId: 'turn', text: 'Follow up' };
const writes: Record<string, (submission: ChatSubmission) => Promise<unknown>> = {
  patch: s => updateSuperAgentChat(id, { addArtifact: { id: 'artifact' } }, s),
  turn: s => startSuperAgentTurn(id, input, s),
  queue: s => enqueueSuperAgentMessage(id, input, s),
  edit: s => updateSuperAgentQueuedMessage(id, 'queued', input, s),
  send: s => sendSuperAgentQueuedMessageNow(id, 'queued', s),
  approve: s => approveSuperAgentAction(id, 'approval', true, false, s),
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setCachedCloudDisklessMode(true);
  onTestFinished(() => {
    clearSuperAgentCache();
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
  });
});

for (const [name, write] of Object.entries(writes)) {
  it.each(['same', 'user', 'workspace', 'return'] as const)(`${name} keeps only the submitted scope (%s)`, async change => {
    const hydration = chatHydration({ stage: 'response', change: change === 'return' ? 'user' : change });
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => url.includes('/account/summary')
      ? hydration.read()
      : hydration.post(init, () => Response.json({ conversation: { id, messages: [] } })));
    const request = write(captureChatSubmission()!);
    const result = change === 'same'
      ? expect(request).resolves.toMatchObject({ conversation: { id } })
      : expect(request).rejects.toBeInstanceOf(AcceptedChatOutsideScope);
    await hydration.finish({ switchBack: change === 'return' });
    await result;
    expect(peekCachedSuperAgentChat(id)?.id).toBe(change === 'same' ? id : undefined);
  });
}
