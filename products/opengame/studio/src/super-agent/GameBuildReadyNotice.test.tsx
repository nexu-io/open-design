// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';

vi.mock('./superAgentClient', () => ({ getSuperAgentChat: vi.fn() }));
vi.mock('../motion/game/gameTracking', () => ({ reportGameClick: vi.fn() }));
vi.mock('./GameBuildWait', async importOriginal => ({
  ...(await importOriginal<typeof import('./GameBuildWait')>()),
  notifyBuildFinishedInBackground: vi.fn(),
}));

import { GameBuildReadyNotice } from './GameBuildReadyNotice';
import { notifyBuildFinishedInBackground } from './GameBuildWait';
import { readBuildWait, writeBuildWait, type BuildWaitRecord } from './buildWaitStore';
import { getSuperAgentChat } from './superAgentClient';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chatFetch = vi.mocked(getSuperAgentChat);
const notify = vi.mocked(notifyBuildFinishedInBackground);
const building: BuildWaitRecord = {
  chatId: 'chat-1', artifactId: 'game:g1', title: 'Fruit Catch', startedAt: 1000, phase: 'building', updatedAt: 0,
};

function conversation(state: string, buildPhase?: string, title?: string) {
  return {
    conversation: {
      state,
      artifacts: [{ id: 'game:g1', ...(buildPhase ? { buildPhase } : {}), ...(title !== undefined ? { title } : {}) }],
    },
  } as unknown as Awaited<ReturnType<typeof getSuperAgentChat>>;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(
    <I18nProvider initialLocale="en">
      <GameBuildReadyNotice viewingChatId={null} onOpenChat={() => {}} />
    </I18nProvider>,
  ));
  return () => act(() => root.unmount());
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  chatFetch.mockReset();
  notify.mockReset();
});

afterEach(() => {
  writeBuildWait(null);
  window.localStorage.clear();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('GameBuildReadyNotice', () => {
  it('reports a playable game as ready even when the run itself failed', async () => {
    writeBuildWait(building);
    chatFetch.mockResolvedValue(conversation('failed', 'ready'));
    const unmount = mount();
    await flush();
    expect(chatFetch).toHaveBeenCalledWith('chat-1', { fresh: true });
    expect(readBuildWait()?.phase).toBe('ready');
    unmount();
  });

  it('keeps following a run that is still waiting', async () => {
    writeBuildWait(building);
    chatFetch.mockResolvedValue(conversation('waiting', 'building'));
    const unmount = mount();
    await flush();
    expect(readBuildWait()?.phase).toBe('building');
    await act(async () => { vi.advanceTimersByTime(10_000); });
    await flush();
    expect(chatFetch).toHaveBeenCalledTimes(2);
    expect(readBuildWait()?.phase).toBe('building');
    unmount();
  });

  it('follows the game name the agent gives while the run is still going', async () => {
    writeBuildWait({ ...building, title: 'Make a game where a basket catches falling fruit and the speed keeps rising' });
    chatFetch.mockResolvedValue(conversation('running', 'building', '  Orchard Catch  '));
    const unmount = mount();
    await flush();
    expect(readBuildWait()).toMatchObject({ phase: 'building', title: 'Orchard Catch' });
    expect(notify).not.toHaveBeenCalled();
    unmount();
  });

  it('keeps the current name when the artifact has no title yet', async () => {
    writeBuildWait(building);
    chatFetch.mockResolvedValue(conversation('running', 'building', '   '));
    const unmount = mount();
    await flush();
    expect(readBuildWait()).toMatchObject({ phase: 'building', title: 'Fruit Catch' });
    unmount();
  });

  it('finishes with the final game name and announces it', async () => {
    writeBuildWait({ ...building, title: 'Make a game where a basket catches falling fruit' });
    chatFetch.mockResolvedValue(conversation('idle', 'ready', 'Orchard Catch'));
    const unmount = mount();
    await flush();
    expect(readBuildWait()).toMatchObject({ phase: 'ready', title: 'Orchard Catch', notified: true });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('Your game is ready', 'Orchard Catch');
    unmount();
  });

  it('stops following a chat that was deleted', async () => {
    writeBuildWait(building);
    chatFetch.mockRejectedValue(new Error('CONVERSATION_NOT_FOUND'));
    const unmount = mount();
    await flush();
    expect(readBuildWait()).toBeNull();
    await act(async () => { vi.advanceTimersByTime(30_000); });
    await flush();
    expect(chatFetch).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('notifies once for a finished build and remembers it', async () => {
    writeBuildWait({ ...building, phase: 'ready' });
    const unmount = mount();
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('Your game is ready', 'Fruit Catch');
    expect(readBuildWait()?.notified).toBe(true);
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('resolves a superseded versioned building placeholder to its ready replacement while polling', async () => {
    writeBuildWait({ ...building, artifactId: 'game:g1@1', title: 'Draft Game' });
    chatFetch.mockResolvedValue({
      conversation: {
        state: 'idle',
        artifacts: [
          {
            id: 'game:g1@1',
            kind: 'game-project',
            projectId: 'g1',
            buildPhase: 'building',
            playableRevision: '1',
            title: 'Draft Game',
            createdAt: 1000,
            updatedAt: 1000,
          },
          {
            id: 'game:g1@4',
            kind: 'game-project',
            projectId: 'g1',
            buildPhase: 'ready',
            playableRevision: '4',
            title: 'Orchard Catch',
            createdAt: 2000,
            updatedAt: 2000,
            presentedAt: 2000,
          },
        ],
      },
    } as unknown as Awaited<ReturnType<typeof getSuperAgentChat>>);
    const unmount = mount();
    await flush();
    expect(readBuildWait()).toMatchObject({
      artifactId: 'game:g1@4',
      phase: 'ready',
      title: 'Orchard Catch',
      notified: true,
    });
    expect(notify).toHaveBeenCalledWith('Your game is ready', 'Orchard Catch');
    unmount();
  });
});
