// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bundledGames } from './gameCatalog';
import { validProperties } from '../../../../tracking/core';
import { studioEvents } from '../../../../tracking/events';
import { trackMotion } from '../tracking';
import { GameCommunityFeed, looksLikeLogo, regionLabel, type CommunityCreateRequest } from './GameCommunityFeed';
import feedData from '../../../../shared/game-community-feed.json';
import { requestCommunityFeed, requestCommunityPost } from './gameCommunityFeedData';
import type { CommunityFeedItem } from './gameCommunityFeedData';

vi.mock('../tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('../../i18n/I18n', () => ({
  useI18n: () => ({
    t: (text: string, vars?: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key) => String(vars?.[key] ?? '')),
    locale: 'en',
  }),
}));

const make = (id: string, patch: Partial<CommunityFeedItem> = {}): CommunityFeedItem => ({
  id,
  type: 'earnings',
  title: { en: `Title ${id}`, 'zh-CN': `标题 ${id}` },
  summary: { en: `Summary ${id}`, 'zh-CN': `摘要 ${id}` },
  sourceUrl: `https://example.com/${id}`,
  sourceName: 'Example',
  sourceSite: 'blog',
  sourceType: 'primary',
  lang: 'en',
  region: 'us',
  gamePlatform: 'web',
  publishedAt: '2026-11-20',
  signal: 'hot',
  engagement: { likes: 1200, views: null, comments: null, readAt: '2026-12-02' },
  selfReported: true,
  verified: true,
  ...patch,
});

const items = [
  make('older', { publishedAt: '2026-11-03' }),
  make('newest', { publishedAt: '2026-11-30', topicId: 'steam-rules', images: ['https://example.com/one.jpg', 'https://example.com/two.jpg'] }),
  make('policy', { type: 'platform', sourceType: 'official', gamePlatform: 'wechat', region: 'cn', publishedAt: '2026-11-10', selfReported: false, engagement: null }),
  make('unverified', { verified: false, publishedAt: '2026-12-01' }),
];

const packets = () => vi.mocked(trackMotion).mock.calls.map(([event, properties]) => ({ event, properties: properties as Record<string, unknown> }));
const cards = () => [...document.querySelectorAll('[data-community-item]')].map(node => node.getAttribute('data-community-item'));
const button = (text: string) => [...document.querySelectorAll('button')].find(node => node.textContent?.includes(text))!;
const click = (node: Element) => act(() => { node.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const created: CommunityCreateRequest[] = [];

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(trackMotion).mockClear();
  created.length = 0;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root.render(<GameCommunityFeed items={items} onCreate={request => created.push(request)} />); });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it('lists verified items newest first and reports one tab view with the item count', () => {
  expect(cards()).toEqual(['newest', 'policy', 'older']);
  const views = packets().filter(row => row.event === 'surface_view');
  expect(views).toHaveLength(1);
  expect(views[0].properties).toMatchObject({ area: 'game_community', element: 'library', news_item_count: 3 });
});

it('marks self-reported amounts and links every card to its original', () => {
  const card = document.querySelector('[data-community-item="newest"]')!;
  expect(card.textContent).toContain('Self-reported');
  expect(card.textContent).toContain('1.2K');
  const link = card.querySelector('a.om-game-community-open')!;
  expect(link.getAttribute('href')).toBe('https://example.com/newest');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  const thumb = card.querySelector('a.om-game-community-thumb')!;
  expect(thumb.getAttribute('target')).toBe('_blank');
  expect(thumb.getAttribute('rel')).toBe('noopener noreferrer');
  const sourceLink = card.querySelector('a.om-game-community-source')!;
  expect(sourceLink.getAttribute('target')).toBe('_blank');
  expect(sourceLink.getAttribute('rel')).toBe('noopener noreferrer');
  const boardLink = document.querySelector('a[data-board-post="newest"]')!;
  expect(boardLink.getAttribute('target')).toBe('_blank');
  expect(boardLink.getAttribute('rel')).toBe('noopener noreferrer');
  expect(document.querySelector('[data-community-item="policy"]')!.textContent).not.toContain('Self-reported');
});

it('filters by content type and reports the choice', () => {
  click(button('Platform programs'));
  expect(cards()).toEqual(['policy']);
  const filter = packets().find(row => row.properties.element === 'filter_option')!;
  expect(filter.properties).toMatchObject({ area: 'game_community', filter_value: 'type-platform' });
});

it('seeds the composer from an item without sending its text to tracking', () => {
  const card = document.querySelector('[data-community-item="policy"]')!;
  click([...card.querySelectorAll('button')].find(node => node.textContent?.includes('Make one like this'))!);
  expect(created).toHaveLength(1);
  expect(created[0].item.id).toBe('policy');
  expect(created[0].prompt).toContain('WeChat Mini Games');
  expect(created[0].prompt).toContain('Title policy');
  expect(created[0].prompt).toContain('https://example.com/policy');
  const packet = packets().find(row => row.properties.element === 'try_prompt')!;
  expect(packet.properties).toMatchObject({ area: 'game_community', news_item_id: 'policy', news_type: 'platform', news_source_type: 'official', position: 2 });
  expect(JSON.stringify(packet.properties)).not.toContain('Title policy');
});

it('reports opening the original with the item position', () => {
  click(document.querySelector('[data-community-item="older"] a.om-game-community-source')!);
  const packet = packets().find(row => row.properties.element === 'open_news_source')!;
  expect(packet.properties).toMatchObject({ news_item_id: 'older', news_type: 'earnings', news_source_type: 'primary', position: 3 });
});

it('sends only properties the tracking schema accepts', () => {
  click(button('Platform programs'));
  click(document.querySelector('[data-community-item="policy"] a')!);
  for (const row of packets()) {
    expect(validProperties(studioEvents, row.event, row.properties), JSON.stringify(row)).toBe(true);
  }
});

it('puts a post\'s first picture beside its text and shows no picture slot when it has none', () => {
  const thumb = document.querySelector('[data-community-item="newest"] .om-game-community-thumb')!;
  const picture = thumb.querySelector('img')!;
  expect(picture.getAttribute('src')).toBe('https://example.com/one.jpg');
  expect(picture.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(thumb.textContent).toContain('+1');
  expect(document.querySelector('[data-community-item="older"] .om-game-community-thumb')).toBeNull();
  click(thumb);
  expect(document.querySelector('[data-community-detail="newest"]')).toBeTruthy();
  click(button('Back to the feed'));
});

it('keeps community navigation in the rail and offers following after a selection', () => {
  const rows = [...document.querySelectorAll('.om-game-community-follow-row')];
  expect(rows.length).toBeGreaterThan(0);
  expect(document.querySelector('.om-game-community-follow-list .om-game-community-follow')).toBeNull();
  click(rows[0].querySelector('.om-game-community-follow-main')!);
  expect(button('Follow')).toBeTruthy();
});

it('narrows the feed to a community picked in the rail and clears it from the chip', () => {
  const row = [...document.querySelectorAll('.om-game-community-follow-row')].find(node => node.textContent?.includes('WeChat Mini Games'))!;
  click(row.querySelector('.om-game-community-follow-main')!);
  expect(cards()).toEqual(['policy']);
  click(document.querySelector('[data-community-chip]')!);
  expect(cards()).toEqual(['newest', 'policy', 'older']);
});

it('likes a post on OpenGame, keeps the mark and reports it without the title', () => {
  localStorage.removeItem('openmotion.game.community.liked');
  const like = document.querySelector('[data-community-item="policy"] .om-game-community-like')!;
  click(like);
  expect(like.getAttribute('aria-pressed')).toBe('true');
  expect(JSON.parse(localStorage.getItem('openmotion.game.community.liked')!)).toEqual(['policy']);
  // The reader's own like plays a pop and a rising +1; taking it back plays nothing new.
  expect(like.getAttribute('data-burst')).toBe('1');
  expect(like.querySelector('.om-game-community-pop')).toBeTruthy();
  expect(like.querySelector('.om-game-community-plus')?.textContent).toBe('+1');
  expect(document.querySelector('[data-community-item="newest"] .om-game-community-like .om-game-community-pop')).toBeNull();
  const packet = packets().find(entry => entry.properties.element === 'like_post')!;
  expect(packet.properties).toMatchObject({ news_item_id: 'policy', selected: true, position: 2 });
  expect(validProperties(studioEvents, packet.event, packet.properties)).toBe(true);
  localStorage.removeItem('openmotion.game.community.liked');
});

it('shows titles in the reader\'s language', () => {
  expect(document.querySelector('[data-community-item="newest"] .om-game-community-open')!.textContent).toBe('Title newest');
});

it('uses silk-mesh avatar without probing site favicons and recovers from a broken author image', async () => {
  const source = make('author', { sourceName: 'GamesIndustry.biz', sourceAvatar: '', gamePlatform: 'steam' });
  const render = async (item: CommunityFeedItem) => {
    await act(async () => { root.render(<GameCommunityFeed items={[item]} onCreate={() => {}} />); });
  };
  const avatar = () => container.querySelector('[data-community-item="author"] .om-game-community-avatar')!;
  await render(source);
  expect(container.querySelector('img[src*="favicon.ico"], img[src=""]')).toBeNull();
  expect(avatar().querySelector('[data-avatar-kind="silk-mesh"]')).not.toBeNull();
  await render({ ...source, sourceAvatar: 'https://example.com/author.jpg' });
  act(() => avatar().querySelector('img')!.dispatchEvent(new Event('error')));
  expect(avatar().querySelector('[data-avatar-kind="silk-mesh"]')).not.toBeNull();
  await render({ ...source, sourceAvatar: 'https://example.com/updated.jpg' });
  expect(avatar().querySelector('img')?.getAttribute('src')).toBe('https://example.com/updated.jpg');
});

it('keeps a visible fallback for missing and failed hot topic images', async () => {
  click(button('Hot topics'));
  const thumb = () => container.querySelector('.om-game-community-topic-thumb')!;
  act(() => thumb().querySelector('img')!.dispatchEvent(new Event('error')));
  expect(thumb().querySelector('img')).toBeNull();
  expect(thumb().querySelector('svg')).toBeTruthy();
  await act(async () => { root.render(<GameCommunityFeed items={[make('other', { topicId: 'steam-rules' })]} onCreate={() => {}} />); });
  expect(thumb().querySelector('svg')).toBeTruthy();
  await act(async () => { root.render(<GameCommunityFeed items={items} onCreate={() => {}} />); });
  act(() => thumb().querySelector('img')!.dispatchEvent(new Event('load')));
  expect(thumb().querySelector('svg')).toBeNull();
  expect(thumb().querySelector('img')?.getAttribute('src')).toBe('https://example.com/one.jpg');
});

it('picks a hot topic to narrow the feed and clears it from the chip', () => {
  click(button('Hot topics'));
  const topic = document.querySelector('.om-game-community-topic')!;
  expect(topic.textContent).toContain('Steam review queue and new rules');
  click(topic);
  expect(cards()).toEqual(['newest']);
  const packet = packets().find(row => row.properties.element === 'open_news_topic')!;
  expect(packet.properties).toMatchObject({ filter_value: 'steam-rules', position: 1 });
  expect(validProperties(studioEvents, packet.event, packet.properties)).toBe(true);
  click(document.querySelector('.om-game-community-topic-chip')!);
  expect(cards()).toEqual(['newest', 'policy', 'older']);
});

it('ranks hot posts beside the feed, links them to the original and switches to topics', () => {
  const rows = [...document.querySelectorAll('[data-board-post]')];
  expect(rows.map(node => node.getAttribute('data-board-post'))).toEqual(['newest', 'older']);
  expect(rows[0].getAttribute('href')).toBe('https://example.com/newest');
  click(rows[0]);
  expect(document.querySelector('[data-community-detail="newest"]')).toBeTruthy();
  click(button('Back to the feed'));
  expect(document.querySelector('.om-game-community-topic[aria-pressed]')).toBeNull();
  click(button('Hot topics'));
  expect(document.querySelectorAll('[data-board-post]')).toHaveLength(0);
  expect(document.querySelector('.om-game-community-topic')!.textContent).toContain('Steam review queue and new rules');
  const packet = packets().find(row => row.properties.element === 'filter_option' && row.properties.filter_value === 'board-topics')!;
  expect(validProperties(studioEvents, packet.event, packet.properties)).toBe(true);
});

it('warms a related template on focus and reports the play action only on click', async () => {
  const game = bundledGames.find(card => !card.multiplayer)!;
  const play = vi.fn();
  act(() => root.render(<GameCommunityFeed items={items} games={[game]} onPlayGame={play} />));
  click(document.querySelector('[data-community-item="newest"] .om-game-community-open')!);
  const target = document.querySelector<HTMLButtonElement>('[data-related-game] button')!;
  const opens = () => packets().filter(entry => entry.properties.element === 'open_game');
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ url: null })));
  try {
    act(() => target.focus());
    await act(async () => { await vi.advanceTimersByTimeAsync(120); });
    const hint = document.head.querySelector<HTMLLinkElement>('link[rel="prefetch"]')!;
    expect(hint.href).toContain(`/games/${encodeURIComponent(game.id)}/play/index.html`);
    hint.dispatchEvent(new Event('load'));
    expect(play).not.toHaveBeenCalled();
    expect(opens()).toHaveLength(0);
    click(target);
    expect(play).toHaveBeenCalledExactlyOnceWith(game);
    expect(opens()).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('opens a post inside the tab with related posts and reactions, then returns to the feed', () => {
  localStorage.removeItem('openmotion.game.community.reactions');
  click(document.querySelector('[data-community-item="newest"] .om-game-community-open')!);
  const detail = document.querySelector('[data-community-detail="newest"]')!;
  expect(detail).toBeTruthy();
  expect(cards()).toEqual([]);
  expect(detail.querySelector('.om-game-community-post-title')!.textContent).toBe('Title newest');
  expect(detail.querySelector('.om-game-community-post-source')!.getAttribute('href')).toBe('https://example.com/newest');
  expect([...detail.querySelectorAll('[data-related-post]')].map(node => node.getAttribute('data-related-post'))).toEqual(['older']);
  const open = packets().find(entry => entry.properties.element === 'open_post')!;
  expect(open.properties).toMatchObject({ news_item_id: 'newest', position: 1 });

  click(detail.querySelector('[data-reaction="fire"]')!);
  expect(detail.querySelector('[data-reaction="fire"]')!.getAttribute('aria-pressed')).toBe('true');
  expect(JSON.parse(localStorage.getItem('openmotion.game.community.reactions')!)).toEqual({ newest: ['fire'] });
  const reaction = packets().find(entry => entry.properties.element === 'react_post')!;
  expect(reaction.properties).toMatchObject({ news_item_id: 'newest', filter_value: 'fire', selected: true });
  for (const row of packets()) expect(validProperties(studioEvents, row.event, row.properties), JSON.stringify(row)).toBe(true);

  click(detail.querySelector('[data-related-post="older"]')!);
  expect(document.querySelector('[data-community-detail="older"]')).toBeTruthy();
  click(button('Back to the feed'));
  expect(cards()).toEqual(['newest', 'policy', 'older']);
  localStorage.removeItem('openmotion.game.community.reactions');
});

it('shows the topic as a hashtag on the card and narrows the feed from it', () => {
  const hashtag = document.querySelector('[data-community-item="newest"] [data-hashtag="steam-rules"]')!;
  expect(hashtag.textContent).toBe('#Steam review queue and new rules');
  click(hashtag);
  expect(cards()).toEqual(['newest']);
  expect(document.querySelector('[data-follow-topic]')).toBeNull();
});

it('stacks the top reactions on a card with one total about a tenth of the Like count, and opens all six', () => {
  localStorage.removeItem('openmotion.game.community.reactions');
  const card = document.querySelector('[data-community-item="policy"]')!;
  const likes = Number(card.querySelector('.om-game-community-like-count')!.textContent!.replace(/,/g, ''));
  const total = Number(card.querySelector('[data-reaction-total]')!.textContent!.replace(/,/g, ''));
  expect(total).toBeGreaterThanOrEqual(1);
  expect(total).toBeLessThanOrEqual(Math.ceil(likes / 10 * 1.4) + 1);
  expect(card.querySelectorAll('.om-game-community-reaction-stack > span').length).toBeLessThanOrEqual(3);
  click(card.querySelector('[data-reaction-add]')!);
  expect(card.querySelectorAll('[data-reaction-picker] [data-reaction]')).toHaveLength(6);
  click(card.querySelector('[data-reaction-picker] [data-reaction="love"]')!);
  expect(card.querySelector('[data-reaction-picker]')).toBeNull();
  expect(Number(card.querySelector('[data-reaction-total]')!.textContent!.replace(/,/g, ''))).toBe(total + 1);
  localStorage.removeItem('openmotion.game.community.reactions');
});

it('treats small or square pictures as logos', () => {
  expect(looksLikeLogo({ naturalWidth: 200, naturalHeight: 200 })).toBe(true);
  expect(looksLikeLogo({ naturalWidth: 600, naturalHeight: 600 })).toBe(true);
  expect(looksLikeLogo({ naturalWidth: 1200, naturalHeight: 630 })).toBe(false);
  expect(looksLikeLogo({ naturalWidth: 0, naturalHeight: 0 })).toBe(true);
});

it('starts the Like count from the original post\'s likes and adds one when the reader likes it', () => {
  localStorage.removeItem('openmotion.game.community.liked');
  const like = document.querySelector('[data-community-item="newest"] .om-game-community-like')!;
  expect(like.querySelector('.om-game-community-like-count')!.textContent).toBe('1.2K');
  // A post without likes on its original starts from a seeded count and gains one when the reader likes it.
  const policyLike = document.querySelector('[data-community-item="policy"] .om-game-community-like')!;
  const seeded = Number(policyLike.querySelector('.om-game-community-like-count')!.textContent!.replace(/,/g, ''));
  expect(seeded).toBeGreaterThanOrEqual(200);
  click(policyLike);
  expect(Number(policyLike.querySelector('.om-game-community-like-count')!.textContent!.replace(/,/g, ''))).toBe(seeded + 1);
  expect(document.querySelector('[data-community-item="newest"] [data-reaction="love"] .om-game-community-reaction-count')).toBeNull();
  localStorage.removeItem('openmotion.game.community.liked');
});

it('sends a signed-out reader to sign-in instead of recording a like or reaction', async () => {
  localStorage.removeItem('openmotion.game.community.liked');
  localStorage.removeItem('openmotion.game.community.reactions');
  const requireSignIn = vi.fn();
  await act(async () => { root.render(<GameCommunityFeed items={items} signedIn={false} onRequireSignIn={requireSignIn} />); });
  const like = document.querySelector('[data-community-item="policy"] .om-game-community-like')!;
  click(like);
  click(document.querySelector('[data-community-item="policy"] [data-reaction-add]')!);
  click(document.querySelector('[data-community-item="policy"] [data-reaction-picker] [data-reaction="love"]')!);
  expect(requireSignIn).toHaveBeenCalledTimes(2);
  expect(like.getAttribute('aria-pressed')).toBe('false');
  expect(localStorage.getItem('openmotion.game.community.liked')).toBeNull();
  expect(localStorage.getItem('openmotion.game.community.reactions')).toBeNull();
});

it('opens straight on the post an entry asked for, and going back spends that request', async () => {
  const bundled = (feedData as CommunityFeedItem[]).find(entry => entry.verified && /^https:/.test(entry.sourceUrl))!;
  requestCommunityPost(bundled.id);
  await act(async () => { root.unmount(); root = createRoot(container); root.render(<GameCommunityFeed />); });
  expect(document.querySelector(`[data-community-detail="${bundled.id}"]`)).toBeTruthy();
  click(button('Back to the feed'));
  expect(document.querySelector('[data-community-detail]')).toBeNull();
  await act(async () => { root.unmount(); root = createRoot(container); root.render(<GameCommunityFeed />); });
  expect(document.querySelector('[data-community-detail]')).toBeNull();
});

it('follows a new entry while staying mounted: a post, then the plain list', async () => {
  const bundled = (feedData as CommunityFeedItem[]).filter(entry => entry.verified && /^https:/.test(entry.sourceUrl));
  await act(async () => { root.unmount(); root = createRoot(container); root.render(<GameCommunityFeed />); });
  expect(document.querySelector('[data-community-detail]')).toBeNull();
  await act(async () => { requestCommunityPost(bundled[0].id); });
  expect(document.querySelector(`[data-community-detail="${bundled[0].id}"]`)).toBeTruthy();
  await act(async () => { requestCommunityPost(bundled[1].id); });
  expect(document.querySelector(`[data-community-detail="${bundled[1].id}"]`)).toBeTruthy();
  await act(async () => { requestCommunityFeed(); });
  expect(document.querySelector('[data-community-detail]')).toBeNull();
});

it('watches the end of the list again after a post is closed', async () => {
  const many = Array.from({ length: 25 }, (_, index) => make(`p${index}`, { publishedAt: `2026-11-${String(index + 1).padStart(2, '0')}` }));
  const observed: Element[] = [];
  const Original = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class { constructor() {} observe(node: Element) { observed.push(node); } disconnect() {} unobserve() {} takeRecords() { return []; } } as unknown as typeof IntersectionObserver;
  try {
    await act(async () => { root.unmount(); root = createRoot(container); root.render(<GameCommunityFeed items={many} />); });
    const before = observed.length;
    click(document.querySelector('.om-game-community-open')!);
    click(button('Back to the feed'));
    expect(observed.length).toBeGreaterThan(before);
    expect(observed[observed.length - 1].isConnected).toBe(true);
  } finally {
    globalThis.IntersectionObserver = Original;
  }
});

it('names every region in the reader\'s language, falling back to the browser\'s country names', () => {
  const t = (key: string) => key;
  expect(regionLabel('ca', t, 'en')).toBe('Canada');
  expect(regionLabel('gh', t, 'en')).toBe('Ghana');
  expect(regionLabel('mx', t, 'zh-CN')).toBe('墨西哥');
  expect(regionLabel('mx', t, 'en')).toBe('Mexico');
});

it('shows a friendly fallback with a return button when an open post disappears from the refreshed feed', async () => {
  click(document.querySelector('[data-community-item="newest"] .om-game-community-open')!);
  expect(document.querySelector('[data-community-detail="newest"]')).toBeTruthy();

  const refreshed = items.filter(entry => entry.id !== 'newest');
  await act(async () => { root.render(<GameCommunityFeed items={refreshed} onCreate={request => created.push(request)} />); });

  const missing = document.querySelector('[data-community-missing="newest"]')!;
  expect(missing).toBeTruthy();
  expect(missing.getAttribute('role')).toBe('status');
  expect(missing.textContent).toContain('This post is no longer in the feed.');
  expect(cards()).toEqual([]);
  const backButton = button('Back to the feed');
  expect(document.activeElement).toBe(backButton);

  click(backButton);
  expect(document.querySelector('[data-community-missing]')).toBeNull();
  expect(cards()).toEqual(['policy', 'older']);
  expect(document.activeElement).toBe(document.querySelector('.om-game-community-chip'));
});

it('leaves modified clicks (including Alt and Meta) to native link navigation instead of opening in-tab detail', () => {
  for (const selector of [
    '[data-community-item="newest"] a.om-game-community-open',
    '[data-community-item="newest"] a.om-game-community-thumb',
    'a[data-board-post="newest"]',
  ]) {
    const anchor = document.querySelector(selector)!;
    for (const init of [{ altKey: true }, { metaKey: true }, { ctrlKey: true }, { shiftKey: true }]) {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
      act(() => { anchor.dispatchEvent(event); });
      expect(event.defaultPrevented, `${selector} ${JSON.stringify(init)}`).toBe(false);
      expect(document.querySelector('[data-community-detail]')).toBeNull();
    }
  }
});

it('renders clean English source labels with zero Chinese characters across cards, leaderboard, and detail view', async () => {
  const mixedRemoteItems: CommunityFeedItem[] = [
    make('roblox-remote', {
      type: 'platform',
      sourceType: 'official',
      sourceSite: 'official',
      sourceName: 'Roblox 开发者论坛官方公告',
      gamePlatform: 'roblox',
      publishedAt: '2026-12-09',
      excerpt: { text: 'Rolling out web play beta.', lang: 'en' },
    }),
    make('steam-remote', {
      type: 'platform',
      sourceType: 'official',
      sourceSite: 'official',
      sourceName: 'Steamworks 官方公告与平台规则',
      gamePlatform: 'steam',
      publishedAt: '2026-12-08',
    }),
    make('gcores-remote', {
      type: 'trend',
      sourceType: 'reported',
      sourceSite: 'gcores',
      lang: 'zh',
      region: 'cn',
      sourceName: '机核游戏开发/行业观察文章',
      gamePlatform: 'steam',
      publishedAt: '2026-12-07',
    }),
    make('astrocade-remote', {
      type: 'platform',
      sourceType: 'official',
      sourceSite: 'official',
      sourceName: 'Astrocade 官方博客',
      gamePlatform: 'web',
      publishedAt: '2026-12-06',
    }),
    make('gi-remote', {
      type: 'trend',
      sourceType: 'reported',
      sourceSite: 'media',
      sourceName: 'GamesIndustry.biz 行业数据与平台政策报道',
      gamePlatform: 'multi',
      publishedAt: '2026-12-05',
    }),
    make('bili-remote', {
      type: 'trend',
      sourceType: 'primary',
      sourceSite: 'bilibili',
      lang: 'zh',
      region: 'cn',
      sourceName: '哔哩哔哩 · 原作追踪',
      gamePlatform: 'steam',
      publishedAt: '2026-12-04',
    }),
  ];

  await act(async () => { root.render(<GameCommunityFeed items={mixedRemoteItems} />); });

  const cjk = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
  const authors = [...document.querySelectorAll('.om-game-community-author')].map(el => el.textContent ?? '');
  expect(authors).toEqual([
    'Roblox DevForum',
    'Steamworks',
    'GCORES',
    'Astrocade Blog',
    'GamesIndustry.biz',
    'Bilibili · Original Trace',
  ]);
  for (const text of [
    ...authors,
    ...[...document.querySelectorAll('.om-game-community-source')].map(el => el.textContent ?? ''),
    ...[...document.querySelectorAll('.om-game-community-topic-meta')].map(el => el.textContent ?? ''),
  ]) {
    expect(text).not.toMatch(cjk);
  }

  // Open detail view and confirm origin header, excerpt caption, source link, and related posts are also CJK-free.
  click(document.querySelector('[data-community-item="roblox-remote"] .om-game-community-open')!);
  const detail = document.querySelector('[data-community-detail="roblox-remote"]')!;
  expect(detail.querySelector('.om-game-community-origin')?.textContent).toContain('Roblox DevForum');
  expect(detail.querySelector('.om-game-community-post-quote figcaption')?.textContent).toContain('Roblox DevForum');
  expect(detail.querySelector('.om-game-community-post-source-name')?.textContent).toBe('Official source · Roblox DevForum');
  for (const el of detail.querySelectorAll('.om-game-community-origin, .om-game-community-post-quote figcaption, .om-game-community-post-source-name, .om-game-community-topic-meta')) {
    expect(el.textContent ?? '').not.toMatch(cjk);
  }
});
