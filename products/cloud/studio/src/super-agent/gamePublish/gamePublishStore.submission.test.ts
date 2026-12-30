// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chatHeaders } from '../../../../shared/chat-submission';
import { persistGameCopy, resetRemixSaveQueues } from '../../motion/game/remixSaveQueue';
import { gameApi } from '../../motion/game/gameCatalogRuntime';
import { setPrivateSwrIdentity } from '../../motion/swrCache';
import type { GameCard } from '../../../../shared/game-contract';
import { bindChatAccount } from '../../motion/chatOwner';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { gamePublishActions, resetGamePublishStore } from './gamePublishStore';

const handoff = vi.fn();
vi.mock('../../motion/superAgentHandoff', () => ({ queueSuperAgentHandoff: (payload: unknown) => handoff(payload) }));

const input = {
  artifactId: 'game:abc',
  chatId: 'chat-1',
  gameId: 'abc12345',
  gameTitle: 'Coin Jar',
  link: { targetId: 'abc12345', filePath: 'index.html', title: 'Coin Jar' },
};

describe('gamePublishStore', () => {
  beforeEach(() => {
    resetGamePublishStore();
    handoff.mockReset();
  });

  it.each([
    ['startHostedTaptapAgent', 'second'],
    ['startHostedTaptapAgent', 'first'],
    ['startCrazyGamesAgent', 'second'],
    ['startCrazyGamesAgent', 'first'],
  ] as const)(
    'keeps the %s click owner across a pending remix save when %s binds next', async (action, nextUser) => {
      const queue = await vi.importActual<typeof import('../../motion/superAgentHandoff')>('../../motion/superAgentHandoff');
      const game = { id: input.gameId, shelfRevision: '16' } as GameCard;
      const save = Promise.withResolvers<GameCard>();
      const write = vi.spyOn(gameApi, 'saveRemixState').mockReturnValue(save.promise);
      const bind = (userId: string, id: string) => bindChatAccount({
        state: 'signed-in', userId, activeWorkspace: { id },
      } as Parameters<typeof bindChatAccount>[0]);
      setCachedCloudDisklessMode(true);
      try {
        // The storage event can precede the refreshed account summary in this tab.
        bind('first', 'original');
        setPrivateSwrIdentity({ userId: nextUser, workspaceId: 'next' });
        gamePublishActions.open(input);
        handoff.mockImplementationOnce(queue.queueSuperAgentHandoff);
        const saving = persistGameCopy(game, { params: {} });
        const pending = gamePublishActions[action](input.artifactId);
        await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
        expect(handoff).not.toHaveBeenCalled();
        bind(nextUser, 'next');
        save.resolve({ ...game, shelfRevision: '17' });
        await Promise.all([saving, pending]);
        const payload = queue.consumeSuperAgentHandoff();
        expect(payload?.autoSend).toBe(true);
        expect(await chatHeaders(payload?.submission)).toMatchObject({
          'x-studio-draft-user-id': 'first', 'x-studio-draft-workspace-id': 'original',
        });
      } finally {
        write.mockRestore();
        resetRemixSaveQueues();
        setPrivateSwrIdentity(null);
        bindChatAccount(null);
        setCachedCloudDisklessMode(null);
      }
    },
  );
});
