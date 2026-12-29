// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18n';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { setPrivateSwrIdentity } from '../swrCache';
import { communityGames } from './gameCatalog';
import { GameStudio } from './GameStudio';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface RecordedRequest {
  url: string;
  method: string;
  body?: string;
}

const communityGame = communityGames[0]!;

function stubCloudApi(requests: RecordedRequest[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });
      const json = (body: unknown) =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      if (url.includes('/games/interactions')) return json({ items: {} });
      if (/\/games\/[^/]+\/play$/.test(url)) {
        return json({
          id: communityGame.id,
          gameId: communityGame.id,
          source: 'community',
          reaction: 0,
          favorite: false,
          likes: 0,
          dislikes: 0,
          favorites: 0,
          plays: 1,
        });
      }
      if (url.includes('/games')) return json({ games: [] });
      return json({});
    }),
  );
}

const playRequests = (requests: RecordedRequest[]) =>
  requests.filter((request) => /\/games\/[^/]+\/play$/.test(request.url));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setPrivateSwrIdentity({ userId: 'user-a', workspaceId: 'ws-a' });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  setCachedCloudDisklessMode(null);
  setPrivateSwrIdentity(null);
  vi.unstubAllGlobals();
});

describe('GameStudio play recording', () => {
  it('posts a play ping for a community game in cloud mode', async () => {
    setCachedCloudDisklessMode(true);
    const requests: RecordedRequest[] = [];
    stubCloudApi(requests);

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={communityGame.id} />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    const plays = playRequests(requests);
    expect(plays).toHaveLength(1);
    expect(plays[0]!.method).toBe('POST');
    expect(plays[0]!.url).toContain(`/cloud-api/games/${communityGame.id}/play`);
    expect(JSON.parse(plays[0]!.body ?? '{}')).toEqual({ source: communityGame.source });
  });

  it('keeps community games out of the local play counter when cloud mode is off', async () => {
    setCachedCloudDisklessMode(false);
    const requests: RecordedRequest[] = [];
    stubCloudApi(requests);

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <GameStudio onExplore={vi.fn()} onOpenMcp={vi.fn()} initialGameId={communityGame.id} />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(playRequests(requests)).toHaveLength(0);
  });
});
