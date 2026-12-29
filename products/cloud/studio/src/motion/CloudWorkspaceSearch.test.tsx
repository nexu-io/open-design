// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { CloudWorkspaceSearch } from './CloudWorkspaceSearch';
import { loadCloudWorkspaceSearchResults } from './workspaceFeatureImports';
import { assetRequest } from './assetClient';
import { gameApi } from './game/gameCatalog';
import { readWorkspacePage, workspacePageHref } from './workspacePageRouting';

vi.mock('./assetClient', () => ({ assetRequest: vi.fn() }));
vi.mock('./useMediaCatalog', () => ({
  useMediaCatalog: () => ({
    catalog: { status: { providers: [] }, models: [] },
    failed: false,
    retry: vi.fn(),
  }),
}));

beforeAll(() => loadCloudWorkspaceSearchResults());

beforeEach(() => {
  vi.useFakeTimers();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(assetRequest).mockResolvedValue({ assets: [], nextOffset: null });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

it.each([false, true])('filters TV studio search hits according to the deployment (enabled: %s)', async enabled => {
  setCloudFeatureOverridesForTest({ opentvCloud: enabled });
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const noop = vi.fn();
  try {
    await act(async () => root.render(<I18nProvider initialLocale="en">
      <CloudWorkspaceSearch initialOpenMethod="pointer" onSkill={noop} onScene={noop} onStudio={noop}
        onAsset={noop} onCommunity={noop} destination={null} onLibrary={noop} onAccount={noop} />
    </I18nProvider>));
    const input = document.querySelector<HTMLInputElement>('.om-workspace-search input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'short drama');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(document.body.textContent?.includes('Short Drama Studio')).toBe(enabled);
  } finally {
    await act(async () => root.unmount());
    setCloudFeatureOverridesForTest(null);
  }
});

describe('CloudWorkspaceSearch games integration', () => {
  it('debounces gameApi.search, aborts stale requests, renders My games + official & community games, and opens hits', async () => {
    const signals: AbortSignal[] = [];
    const searchSpy = vi.spyOn(gameApi, 'search').mockImplementation(async (query, options) => {
      if (options?.signal) signals.push(options.signal);
      return {
        query,
        projects: [
          {
            id: 'my-drift',
            title: 'My Drift Draft',
            description: 'Custom racer',
            genre: 'racing',
            style: '3d',
            status: 'ready',
            cover: null,
            revision: 'r1',
            updatedAt: '2026-12-02T10:00:00.000Z',
          },
        ],
        templates: [
          {
            id: 'daily-drift-3d',
            title: 'Daily Drift 3D',
            description: 'Official drift template',
            genre: 'racing',
            style: '3d',
            cover: null,
            source: 'template',
            templatePublicationId: '12345678-1234-4123-8123-123456789abc',
          },
          {
            id: 'community-turbo-kart',
            title: 'Turbo Kart Rally',
            description: 'Kart racing with drifting',
            genre: 'racing',
            style: '3d',
            cover: null,
            source: 'community',
            external: {
              url: 'https://bridge-mind.github.io/turbo-kart-rally/',
              author: '@bridgemindai',
              postUrl: 'https://x.com/bridgemindai/status/2102451997395866021',
              model: 'Opus 5.5',
              embeddable: true,
            },
            i18n: { 'zh-CN': { title: 'Turbo Kart 卡丁车' } },
          },
        ],
      };
    });

    const onOpenGame = vi.fn();
    const noop = vi.fn();
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    const setInputValue = async (input: HTMLInputElement, value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };

    try {
      await act(async () => {
        root.render(
          <I18nProvider>
            <CloudWorkspaceSearch
              onSkill={noop}
              onScene={noop}
              onStudio={noop}
              onAsset={noop}
              onCommunity={noop}
              onOpenGame={onOpenGame}
              destination={null}
              onLibrary={noop}
              onAccount={noop}
            />
          </I18nProvider>,
        );
      });

      // Open popover
      await act(async () => {
        container.querySelector<HTMLButtonElement>('button')!.click();
      });
      const input = document.querySelector<HTMLInputElement>('.om-workspace-search input')!;
      expect(searchSpy).not.toHaveBeenCalled();

      // Rapid typing cancels first debounced query before it fires
      await setInputValue(input, 'dri');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(searchSpy).not.toHaveBeenCalled();

      await setInputValue(input, 'drift');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });

      expect(searchSpy).toHaveBeenCalledTimes(1);
      expect(searchSpy).toHaveBeenCalledWith('drift', expect.objectContaining({ scope: 'all', limit: 12 }));
      expect(document.body.textContent).toContain('My Drift Draft');
      expect(document.body.textContent).toContain('Daily Drift 3D');
      expect(document.body.textContent).toContain('@bridgemindai');

      // Typing another query aborts the previous signal
      await setInputValue(input, 'kart');
      expect(signals[0]?.aborted).toBe(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });

      const communityButton = [...document.querySelectorAll<HTMLButtonElement>('.om-search-results button')].find(
        btn => btn.textContent?.includes('@bridgemindai'),
      )!;
      expect(communityButton).toBeTruthy();
      await act(async () => {
        communityButton.click();
      });
      expect(onOpenGame).toHaveBeenCalledWith('community-turbo-kart');
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('shows a retry button when game search fails and re-fetches on retry or account change', async () => {
    const searchSpy = vi
      .spyOn(gameApi, 'search')
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue({
        query: 'fish',
        projects: [],
        templates: [
          {
            id: 'catch-fish',
            title: 'Catch Fish',
            description: 'Hook fish',
            genre: 'casual',
            style: null,
            cover: null,
            source: 'template',
          },
        ],
      });

    const noop = vi.fn();
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <I18nProvider>
            <CloudWorkspaceSearch
              initialOpenMethod="pointer"
              onSkill={noop}
              onScene={noop}
              onStudio={noop}
              onAsset={noop}
              onCommunity={noop}
              onOpenGame={noop}
              destination={null}
              onLibrary={noop}
              onAccount={noop}
            />
          </I18nProvider>,
        );
      });

      const input = document.querySelector<HTMLInputElement>('.om-workspace-search input')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'fish');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });

      const retryBtn = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
        btn => btn.textContent === 'Retry loading games',
      )!;
      expect(retryBtn).toBeTruthy();
      expect(document.body.textContent).not.toContain('No matches');

      await act(async () => {
        retryBtn.click();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(document.body.textContent).toContain('Catch Fish');

      // Account switch triggers a fresh search so stale projects cannot remain visible
      await act(async () => {
        window.dispatchEvent(new Event('motion:account-changed'));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(searchSpy).toHaveBeenCalledTimes(3);
    } finally {
      await act(async () => root.unmount());
    }
  });
});

describe('workspacePageRouting cloud agent gameId deep-linking', () => {
  it('preserves game query parameter on /agent?mode=game and drops it when switching modes', () => {
    const href = workspacePageHref('https://opengame.example.test/explore', {
      superAgent: true,
      superAgentChat: null,
      superAgentMode: 'game',
      gameId: 'community-little-prince',
      templates: false,
    });
    const parsedUrl = new URL(href, 'https://opengame.example.test');
    expect(parsedUrl.pathname).toBe('/agent');
    expect(parsedUrl.searchParams.get('mode')).toBe('game');
    expect(parsedUrl.searchParams.get('game')).toBe('community-little-prince');

    const roundTrip = readWorkspacePage(parsedUrl.search, parsedUrl.hash, parsedUrl.pathname);
    expect(roundTrip.superAgent).toBe(true);
    expect(roundTrip.superAgentMode).toBe('game');
    expect(roundTrip.gameId).toBe('community-little-prince');

    const switchedHref = workspacePageHref(parsedUrl.href, { superAgentMode: 'design' });
    const switchedUrl = new URL(switchedHref, 'https://opengame.example.test');
    expect(switchedUrl.searchParams.get('mode')).toBe('design');
    expect(switchedUrl.searchParams.get('game')).toBeNull();
  });
});
