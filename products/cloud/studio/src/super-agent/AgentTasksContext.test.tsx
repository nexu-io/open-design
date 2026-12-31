// @vitest-environment happy-dom
import { act, useEffect } from 'react';
import { expect, it, vi } from 'vitest';
import { cleanupMounted, mountHost } from '../components/ui/mountHost.testHelpers';
import { AgentTasksProvider, useOptionalAgentTasks } from './AgentTasksContext';

const { owner, list, change, getChat } = vi.hoisted(() => ({ change: vi.fn(), owner: vi.fn(() => 'account'), list: vi.fn(), getChat: vi.fn() }));
vi.mock('../utils/cloudRuntime', () => ({ isKnownCloudGuest: () => false, useIsKnownCloudGuest: () => false }));
vi.mock('./useReadTaskResults', () => ({ useReadTaskResults: () => ({}) }));
vi.mock('./superAgentClient', () => ({
  superAgentCacheOwner: owner,
  subscribeSuperAgentCacheOwner: () => () => {},
  listSuperAgentChats: list,
  getSuperAgentChat: getChat,
  deleteSuperAgentChat: change,
  dismissExternalSuperAgentTask: change,
  updateSuperAgentChat: change,
  peekCachedSuperAgentChatList: () => undefined,
  peekCachedSuperAgentExternalTasks: () => undefined,
}));

it.each(['resolved', 'rejected'])('ignores a %s refresh after the task provider releases its owner', async (outcome) => {
  const request = Promise.withResolvers<unknown>();
  list.mockReturnValueOnce(request.promise);
  mountHost(<AgentTasksProvider activeChatId={null}><div /></AgentTasksProvider>);
  cleanupMounted();
  expect(list).toHaveBeenCalled();
  owner.mockClear();
  await act(async () => {
    if (outcome === 'resolved') request.resolve({ conversations: [] });
    else request.reject(new Error('The previous mount ended'));
  });
  expect(owner).not.toHaveBeenCalled();
});

it('does not consult a released owner after task mutations complete', async () => {
  const request = Promise.withResolvers<unknown>();
  list.mockResolvedValueOnce({ conversations: [] });
  change.mockReturnValue(request.promise);
  const changes: Promise<unknown>[] = [];
  function Tasks() {
    const tasks = useOptionalAgentTasks()!;
    useEffect(() => {
      changes.push(tasks.dismissExternalTask('game', 'project'), tasks.togglePin('chat', true),
        tasks.rename('chat', 'title'), tasks.remove('chat'));
    }, [tasks]);
    return null;
  }
  mountHost(<AgentTasksProvider activeChatId={null}><Tasks /></AgentTasksProvider>);
  cleanupMounted();
  expect(changes.length).toBeGreaterThanOrEqual(4);
  owner.mockClear();
  await act(async () => {
    request.resolve({ conversation: { id: 'chat' } });
    await Promise.all(changes);
  });
  expect(owner).not.toHaveBeenCalled();
});

it('pauses background task polling while the document is hidden and resumes when visible', async () => {
  vi.useFakeTimers();
  const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  let visibility: DocumentVisibilityState = 'hidden';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  try {
    getChat.mockReset();
    getChat.mockResolvedValue({ conversation: { id: 'bg-1', state: 'running', updatedAt: 10 } });
    list.mockResolvedValue({
      conversations: [{ id: 'bg-1', title: 'Background run', state: 'running', updatedAt: 10 }],
      externalTasks: [],
    });
    mountHost(<AgentTasksProvider activeChatId={null}><div /></AgentTasksProvider>);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(getChat).not.toHaveBeenCalled();

    visibility = 'visible';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(getChat).toHaveBeenCalledWith('bg-1', { fresh: true });
  } finally {
    cleanupMounted();
    if (originalVisibility) Object.defineProperty(document, 'visibilityState', originalVisibility);
    else delete (document as { visibilityState?: DocumentVisibilityState }).visibilityState;
    vi.useRealTimers();
  }
});

it('does not start a second refresh when the document becomes visible mid-poll', async () => {
  vi.useFakeTimers();
  const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  let visibility: DocumentVisibilityState = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  const request = Promise.withResolvers<unknown>();
  try {
    getChat.mockReset();
    getChat.mockReturnValue(request.promise);
    list.mockResolvedValue({
      conversations: [{ id: 'bg-1', title: 'Background run', state: 'running', updatedAt: 10 }],
      externalTasks: [],
    });
    mountHost(<AgentTasksProvider activeChatId={null}><div /></AgentTasksProvider>);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(getChat).toHaveBeenCalledTimes(1);

    visibility = 'hidden';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(getChat).toHaveBeenCalledTimes(1);

    request.resolve({ conversation: { id: 'bg-1', state: 'running', updatedAt: 20 } });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  } finally {
    cleanupMounted();
    if (originalVisibility) Object.defineProperty(document, 'visibilityState', originalVisibility);
    else delete (document as { visibilityState?: DocumentVisibilityState }).visibilityState;
    vi.useRealTimers();
  }
});
