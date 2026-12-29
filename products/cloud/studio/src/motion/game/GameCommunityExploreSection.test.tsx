// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validProperties } from '../../../../tracking/core';
import { studioEvents } from '../../../../tracking/events';
import { trackMotion } from '../tracking';
import { NewsColumn } from '../HomeNews';
import { exploreCommunityCards } from './gameCommunityExplore';
import { GameCommunityExploreSection } from './GameCommunityExploreSection';
import { bundledCommunityItems, consumeCommunityEntryTarget, consumeCommunityTabRequest, replaceCommunityItems } from './gameCommunityFeedData';

vi.mock('../tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('../../i18n/I18n', () => ({
  useI18n: () => ({
    t: (text: string, vars?: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key) => String(vars?.[key] ?? '')),
    locale: 'en',
  }),
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(trackMotion).mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

function render(onOpen = vi.fn()) {
  act(() => root.render(<GameCommunityExploreSection onOpen={onOpen} />));
  return onOpen;
}

it('previews real English posts as cards with their original pictures', () => {
  render();
  const section = host.querySelector('[data-game-community-explore]')!;
  expect(section.querySelector('h2')?.textContent).toBe('What people who make games are reading');
  const cards = section.querySelectorAll('.om-explore-community-card');
  expect(cards.length).toBeGreaterThan(2);
  const img = cards[0].querySelector('img')!;
  expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(img.getAttribute('loading')).toBe('lazy');
});

it('opens a post on the Community tab with its detail and reports the post without its title or link', async () => {
  const onOpen = render();
  const card = host.querySelector<HTMLButtonElement>('.om-explore-community-card')!;
  const postId = card.dataset.communityPost!;
  act(() => card.click());
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(consumeCommunityTabRequest()).toBe(true);
  expect(consumeCommunityEntryTarget()).toEqual({ postId });
  await flush();
  const [event, properties] = vi.mocked(trackMotion).mock.calls.at(-1)!;
  expect(event).toBe('ui_click');
  expect(properties).toMatchObject({ page_name: 'explore', area: 'explore_featured', element: 'open_post', news_item_id: postId });
  expect(properties).toHaveProperty('news_source_type');
  expect(JSON.stringify(properties)).not.toMatch(/https?:|Title/);
  expect(validProperties(studioEvents, event, properties)).toBe(true);
});

it('opens the whole community from View all without reopening an earlier post', async () => {
  const onOpen = render();
  act(() => host.querySelector<HTMLButtonElement>('.om-explore-community-card')!.click());
  act(() => host.querySelector<HTMLButtonElement>('.om-explore-grid-action')!.click());
  expect(onOpen).toHaveBeenCalledTimes(2);
  expect(consumeCommunityEntryTarget()).toBeNull();
  await flush();
  const rows = vi.mocked(trackMotion).mock.calls.map(([event, properties]) => ({ event, properties }));
  expect(rows.map(row => (row.properties as { element: string }).element)).toEqual(['open_post', 'open_studio']);
  for (const row of rows) expect(validProperties(studioEvents, row.event, row.properties), JSON.stringify(row)).toBe(true);
});

it('drops a card whose picture fails and fills the row with the next post', () => {
  render();
  const ids = () => [...host.querySelectorAll<HTMLElement>('[data-community-post]')].map(card => card.dataset.communityPost);
  const before = ids();
  const first = host.querySelector('[data-community-post] img')!;
  act(() => { first.dispatchEvent(new Event('error')); });
  const after = ids();
  expect(after).not.toContain(before[0]);
  expect(after.length).toBe(before.length);
});

it('renders clean English news sources in HomeNews and Explore community cards without Chinese leakage', () => {
  const cjk = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
  const topIds = exploreCommunityCards(bundledCommunityItems, 60, 6).slice(0, 2).map(card => card.item.id);
  expect(topIds).toHaveLength(2);
  const legacyRemote = bundledCommunityItems.map(entry => (
    entry.id === topIds[0]
      ? { ...entry, lang: 'en', sourceSite: 'steam', sourceName: 'Steam · Probably Stolen 开发团队公告' }
      : entry.id === topIds[1]
        ? { ...entry, lang: 'en', sourceSite: 'official', sourceName: 'Roblox 开发者论坛官方公告' }
        : entry
  ));

  try {
    replaceCommunityItems(legacyRemote);
    act(() => root.render(
      <div>
        <NewsColumn onOpen={() => {}} onViewAll={() => {}} />
        <GameCommunityExploreSection onOpen={() => {}} />
      </div>,
    ));

    const homeSources = [...host.querySelectorAll('.om-home-news-item small')].map(el => el.textContent ?? '');
    const exploreSources = [...host.querySelectorAll('.om-explore-community-source')].map(el => el.textContent ?? '');
    expect(homeSources).toContain('Steam · Probably Stolen Dev Team');
    expect(homeSources).toContain('Roblox DevForum');
    expect(exploreSources).toContain('Steam · Probably Stolen Dev Team');
    expect(exploreSources).toContain('Roblox DevForum');
    for (const label of [...homeSources, ...exploreSources]) {
      expect(label.trim().length).toBeGreaterThan(0);
      expect(label).not.toMatch(cjk);
    }
  } finally {
    replaceCommunityItems(bundledCommunityItems);
  }
});
