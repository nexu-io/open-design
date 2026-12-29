// @vitest-environment happy-dom
import { act, useEffect } from 'react';
import { expect, it, vi } from 'vitest';
import { cleanupMounted, mountHost } from '../components/ui/mountHost.testHelpers';
import { AgentTasksProvider, useOptionalAgentTasks } from './AgentTasksContext';

const { owner, list, change } = vi.hoisted(() => ({ change: vi.fn(), owner: vi.fn(() => 'account'), list: vi.fn() }));
vi.mock('../utils/cloudRuntime', () => ({ isKnownCloudGuest: () => false, useIsKnownCloudGuest: () => false }));
vi.mock('./useReadTaskResults', () => ({ useReadTaskResults: () => ({}) }));
vi.mock('./superAgentClient', () => ({
  superAgentCacheOwner: owner,
  subscribeSuperAgentCacheOwner: () => () => {},
  listSuperAgentChats: list,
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
