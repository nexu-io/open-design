// @vitest-environment happy-dom
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import type { ChatSubmission } from '../../../shared/chat-submission';
import { beginPrivateOwnerVerification, setPrivateSwrIdentity } from '../motion/swrCache';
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

it('pauses a turn in an existing Motion chat if verification starts while resolving headers', async () => {
  const account = { userId: 'first', workspaceId: 'shared' };
  setPrivateSwrIdentity(account);
  onTestFinished(() => { setPrivateSwrIdentity(null); });
  const request = vi.fn(async () => Response.json({ conversation: { id, messages: [] } }));
  vi.stubGlobal('fetch', request);
  const owner = { user: account.userId, workspace: account.workspaceId };
  const submission = { binding: {}, initial: Promise.resolve(owner) };
  const turn = { ...input, mode: 'motion' as const };
  const pending = startSuperAgentTurn(id, turn, submission);
  beginPrivateOwnerVerification();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(request).not.toHaveBeenCalled();
  setPrivateSwrIdentity(account);
  await startSuperAgentTurn(id, turn, submission);
  expect(request).toHaveBeenCalledOnce();
});

it('blocks Odi, annotation, file and ticket writes during owner verification', async () => {
  const { gatewayRequest } = await import('../motion/gatewayClient');
  const { requestUploadTicket } = await import('../hooks/cloudDirectUpload');
  const { uploadSuperAgentFile, uploadSuperAgentAnnotationImage } = await import('./superAgentClient');
  const account = { userId: 'first', workspaceId: 'shared' };
  const submission = { binding: { owner: { user: account.userId, workspace: account.workspaceId } } };
  setPrivateSwrIdentity(account);
  onTestFinished(() => setPrivateSwrIdentity(null));
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  beginPrivateOwnerVerification();
  for (const submit of [
    () => gatewayRequest('personal-agent/turns', 'POST', { text: 'Continue' }, { submission }),
    () => requestUploadTicket({ purpose: 'library_asset' }),
    () => uploadSuperAgentFile(new File(['text'], 'notes.txt'), undefined, { submission }),
    () => uploadSuperAgentAnnotationImage(id, 'data:image/png;base64,AA==', 'preview', undefined, submission),
  ]) await expect(submit()).rejects.toMatchObject({ name: 'AbortError' });
  expect(request).not.toHaveBeenCalled();
});
