// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validProperties } from '../../../tracking/core.ts';
import { studioEvents } from '../../../tracking/events.ts';
import { I18nProvider } from '../i18n/I18n';
import { bundledGames } from '../motion/game/gameCatalog';

const sent: { event: string; properties: Record<string, unknown> }[] = [];
vi.mock('../motion/tracking', () => ({
  trackMotion: vi.fn(async (event: string, properties: Record<string, unknown>) => {
    sent.push({ event, properties });
    return 'queued';
  }),
}));

const { loadReportingTransport } = await import('../motion/reporting');
await loadReportingTransport();
const { ModeResourceShowcase, SUPER_AGENT_MODES } = await import('./ModeResourceShowcase');

const gameMode = SUPER_AGENT_MODES.find(mode => mode.id === 'game')!;
let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  sent.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ games: bundledGames.slice(0, 6) }),
  })));
});

afterEach(() => {
  if (root) {
    act(() => { root!.unmount(); });
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('reports Super Agent game market open, filter, search, and remix events matching the studio telemetry schema', async () => {
  const onPlayGame = vi.fn();
  const onRemixGame = vi.fn(async () => null);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  const onApplyTemplate = vi.fn();

  await act(async () => {
    root!.render(
      <I18nProvider>
        <ModeResourceShowcase
          active
          mode={gameMode}
          attachments={[]}
          onToggleAttachment={() => {}}
          onPlayGame={onPlayGame}
          onRemixGame={onRemixGame}
          composer={<div />}
          onApplyTemplate={onApplyTemplate}
          onPickPrompt={() => {}}
          onOpenAllResources={() => {}}
        />
      </I18nProvider>,
    );
  });

  // Flush initial catalog fetch microtasks.
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });

  const tileCover = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-cover');
  expect(tileCover).toBeTruthy();
  await act(async () => { tileCover!.click(); });
  expect(onPlayGame).toHaveBeenCalledTimes(1);

  const remixButton = container.querySelector<HTMLButtonElement>('.om-sa-game-tile-remix');
  expect(remixButton).toBeTruthy();
  await act(async () => { remixButton!.click(); });
  expect(onApplyTemplate).toHaveBeenCalledWith({ remix: true });

  const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-sa-showcase-tab'));
  const portraitTab = tabs.find(tab => tab.textContent?.includes('Portrait'));
  if (portraitTab) {
    await act(async () => { portraitTab.click(); });
  }

  const searchInput = container.querySelector<HTMLInputElement>('input[aria-label="Search games"]');
  expect(searchInput).toBeTruthy();
  const setSearchValue = (value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(searchInput, value);
    searchInput!.dispatchEvent(new Event('input', { bubbles: true }));
  };
  await act(async () => {
    searchInput!.focus();
    setSearchValue('z');
  });
  await act(async () => { vi.advanceTimersByTime(1600); });
  expect(sent.filter(row => row.event === 'game_search_result')).toHaveLength(0);

  await act(async () => { setSearchValue('zzznomatch'); });
  // Brief mid-typing pauses under the settle threshold must not emit a search result.
  await act(async () => { vi.advanceTimersByTime(500); });
  expect(sent.filter(row => row.event === 'game_search_result')).toHaveLength(0);
  await act(async () => { vi.advanceTimersByTime(1100); });

  const clicks = sent.filter(row => row.event === 'ui_click').map(row => row.properties);
  expect(clicks.some(row => row.area === 'game_market' && row.element === 'open_game' && typeof row.game_id === 'string')).toBe(true);
  expect(clicks.some(row => row.area === 'game_market' && row.element === 'remix_game' && typeof row.game_id === 'string')).toBe(true);
  expect(clicks.some(row => row.area === 'game_market' && row.element === 'search_focus')).toBe(true);
  if (portraitTab) {
    expect(clicks.some(row => row.area === 'game_market' && row.element === 'category_select')).toBe(true);
  }

  const searches = sent.filter(row => row.event === 'game_search_result').map(row => row.properties);
  expect(searches).toEqual([
    expect.objectContaining({
      page_name: 'creative_studio',
      studio_id: 'game',
      area: 'game_market',
      search_keyword: 'zzznomatch',
      result_count: 0,
      outcome: 'success',
    }),
  ]);

  const channelTabs = [...container!.querySelectorAll<HTMLButtonElement>('.om-sa-game-showcase-tab')];
  expect(channelTabs.map(tab => tab.textContent)).toEqual(['Free assets', 'Leaderboards', 'Community']);
  const leaderboardTab = channelTabs.find(tab => tab.textContent === 'Leaderboards');
  const allGamesTab = [...container!.querySelectorAll<HTMLButtonElement>('.om-sa-game-showcase-tabs [role="tab"]')].find(
    tab => tab.querySelector('span')?.textContent === 'All games',
  );
  const communityTab = channelTabs.find(tab => tab.textContent === 'Community');
  expect(leaderboardTab?.getAttribute('aria-selected')).toBe('false');

  // Visiting Leaderboards must not reset the template query or emit another search result.
  await act(async () => { leaderboardTab!.click(); });
  const activePanel = '[role="tabpanel"]:not([inert]):not([hidden])';
  expect(container!.querySelector(`${activePanel} .om-game-boards`)).not.toBeNull();
  expect(container!.querySelector('input[aria-label="Search games"]')).toBeNull();
  await act(async () => { allGamesTab!.click(); });
  const activeSearchInput = container!.querySelector<HTMLInputElement>('input[aria-label="Search games"]');
  expect(activeSearchInput?.value).toBe('zzznomatch');
  await act(async () => { vi.advanceTimersByTime(1600); });
  expect(sent.filter(row => row.event === 'game_search_result')).toHaveLength(searches.length);

  // Pressing Enter settles a query immediately without duplicating when the timer later expires.
  await act(async () => {
    activeSearchInput!.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(activeSearchInput, 'racing');
    activeSearchInput!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(sent.filter(row => row.event === 'game_search_result')).toHaveLength(searches.length);
  await act(async () => {
    activeSearchInput!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(sent.filter(row => row.event === 'game_search_result')).toHaveLength(searches.length + 1);
  expect(sent.filter(row => row.event === 'game_search_result').at(-1)?.properties).toEqual(
    expect.objectContaining({ search_keyword: 'racing' }),
  );
  await act(async () => { vi.advanceTimersByTime(1600); });
  expect(sent.filter(row => row.event === 'game_search_result')).toHaveLength(searches.length + 1);

  // Clearing a half-typed query must not emit a zero-result search on blur.
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(activeSearchInput, 'fangk');
    activeSearchInput!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const clearBtn = container!.querySelector<HTMLButtonElement>('.om-sa-game-search-clear');
  expect(clearBtn).toBeTruthy();
  await act(async () => {
    activeSearchInput!.dispatchEvent(new FocusEvent('blur', { bubbles: true, relatedTarget: clearBtn }));
    clearBtn!.click();
  });
  await act(async () => { vi.advanceTimersByTime(1600); });
  expect(sent.filter(row => row.event === 'game_search_result')).toHaveLength(searches.length + 1);

  await act(async () => { communityTab!.click(); });
  expect(communityTab?.getAttribute('aria-selected')).toBe('true');
  expect(sent.filter(row => row.event === 'ui_click').map(row => row.properties)).toContainEqual(
    expect.objectContaining({ area: 'game_market', element: 'category_select', filter_value: 'news' }),
  );

  for (const row of sent) {
    expect(validProperties(studioEvents, row.event, row.properties), `${row.event} ${JSON.stringify(row.properties)}`).toBe(true);
  }
});
