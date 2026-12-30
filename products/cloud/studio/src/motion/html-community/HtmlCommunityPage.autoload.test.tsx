// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  HtmlCommunityCategory,
  HtmlCommunityFeedResponse,
  HtmlCommunityItem,
} from '../../../../shared/html-community';
import { I18nProvider } from '../../i18n/I18n';
import { HtmlCommunityPage } from './HtmlCommunityPage';
import * as tracking from './htmlExploreTracking';
import { subscribeEntitlementModal } from '../entitlementModalBus';
import { HtmlCommunityApiError, htmlCommunityClient } from './htmlCommunityClient';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeItem(id: string, title: string, category: HtmlCommunityCategory, authorId: string): HtmlCommunityItem {
  return {
    id,
    slug: id,
    title,
    description: `${title} description`,
    category,
    tags: [category, 'html5'],
    sourceKind: 'user-published',
    deploymentMode: 'cloud',
    shareUrl: `https://open-design.app/artifact/${id}`,
    previewUrl: 'about:blank',
    coverUrl: null,
    authorId,
    authorName: authorId,
    authorHandle: `@${authorId}`,
    authorAvatar: null,
    visibility: 'public',
    moderationStatus: 'approved',
    moderationReason: null,
    reviewedAt: 1_750_000_000_000,
    allowRemix: true,
    qualityScore: 85,
    createdAt: 1_750_000_000_000,
    updatedAt: 1_750_000_000_000,
    publishedAt: 1_750_000_000_000,
    stats: {
      views: 120,
      plays: 25,
      likes: 18,
      remixes: 2,
      comments: 0,
      shares: 1,
      reactions: {},
    },
  };
}

function makeFeedResponse(
  items: HtmlCommunityItem[],
  nextCursor: string | null,
  total = 12,
): HtmlCommunityFeedResponse {
  return {
    items,
    total,
    nextCursor,
    sort: 'for_you',
    categoryCounts: { all: total, games: total },
    hotItems7d: [],
    hotItems30d: [],
    hotTopics: [],
    suggestedAuthors: [],
    pendingModerationCount: 0,
    viewer: {
      viewerId: 'viewer-1',
      likedIds: [],
      bookmarkedIds: [],
      reactions: {},
      follows: { categories: [], topics: [], authors: [] },
    },
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface RecordedObserver {
  options: IntersectionObserverInit | undefined;
  targets: Element[];
  callback: IntersectionObserverCallback;
  instance: IntersectionObserver;
  disconnected: boolean;
}

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

describe('HtmlCommunityPage automatic scroll loading', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let originalIO: typeof IntersectionObserver;
  let originalRO: typeof ResizeObserver | undefined;
  let observers: RecordedObserver[];

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    observers = [];
    originalIO = globalThis.IntersectionObserver;
    originalRO = globalThis.ResizeObserver;

    class RecordingIntersectionObserver {
      readonly root = null;
      readonly rootMargin = '';
      readonly thresholds = [0];
      private readonly record: RecordedObserver;

      constructor(cb: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        this.record = {
          options,
          targets: [],
          callback: cb,
          instance: this as unknown as IntersectionObserver,
          disconnected: false,
        };
        observers.push(this.record);
      }

      observe(target: Element) {
        this.record.targets.push(target);
      }

      unobserve() {}

      disconnect() {
        this.record.disconnected = true;
      }

      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }

    globalThis.IntersectionObserver = RecordingIntersectionObserver as unknown as typeof IntersectionObserver;
    if (typeof globalThis.ResizeObserver === 'undefined') {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver;
    }
  });

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
      root = null;
    });
    container.remove();
    globalThis.IntersectionObserver = originalIO;
    if (originalRO) globalThis.ResizeObserver = originalRO;
    vi.restoreAllMocks();
  });

  it('searches for suggested titles and clears the workspace query', async () => {
    vi.spyOn(tracking, 'trackHtmlExploreSearch').mockImplementation(() => {});
    const feed = vi.spyOn(htmlCommunityClient, 'fetchFeed').mockResolvedValue(makeFeedResponse([
      makeItem('1', 'Orbit Game', 'games', 'alice'),
      makeItem('2', 'Orbit Game', 'games', 'bob'),
      makeItem('3', 'Chess', 'games', 'bob'),
    ], null, 3));
    root = createRoot(container);
    await act(async () => {
      root!.render(<I18nProvider locale="en"><HtmlCommunityPage workspaceRail
        onRemixItem={() => {}} onOpenProfile={() => {}} onOpenMcp={() => {}} /></I18nProvider>);
    });
    const input = container.querySelector<HTMLInputElement>('[role="combobox"][aria-label="Search HTML works"]')!;
    expect(input.hidden).toBe(true);
    const press = (key: string) => act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    });
    await vi.waitFor(() => expect(document.activeElement).toBe(input));
    expect(input.hidden).toBe(false);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'orb');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const options = container.querySelectorAll('[role="listbox"] [role="option"]');
    expect(Array.from(options, node => node.textContent)).toEqual(['Orbit Game']);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await press('ArrowDown');
      await press('Enter');
      expect(input.value).toBe('Orbit Game');
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(feed).toHaveBeenLastCalledWith(expect.objectContaining({ query: 'Orbit Game' }));
      await press('Escape');
      expect(input.value).toBe('');
      expect(container.querySelector('[role="listbox"]')).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(feed).toHaveBeenLastCalledWith(expect.objectContaining({ query: undefined }));
      await press('Escape');
      expect(document.activeElement).not.toBe(input);
      expect(input.hidden).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['drop', 'picker'])('tracks one create action for a hero upload via %s', async source => {
    vi.spyOn(htmlCommunityClient, 'fetchFeed').mockResolvedValue(makeFeedResponse([], null, 0));
    vi.spyOn(htmlCommunityClient, 'fetchWorkspaceProjects').mockResolvedValue({ projects: [] });
    const track = vi.spyOn(tracking, 'trackHtmlExploreAction').mockImplementation(() => {});
    root = createRoot(container);
    await act(async () => {
      root!.render(<I18nProvider locale="en"><HtmlCommunityPage workspaceRail
        onRemixItem={() => {}} onOpenProfile={() => {}} onOpenMcp={() => {}} /></I18nProvider>);
    });
    const input = container.querySelector<HTMLInputElement>('.om-html-hero input[type="file"]')!;
    const files = [new File(['<!doctype html><title>Demo</title>'], 'index.html')];
    await act(async () => {
      if (source === 'drop') {
        const drop = new Event('drop', { bubbles: true, cancelable: true });
        Object.defineProperty(drop, 'dataTransfer', { value: { files, types: ['Files'] } });
        input.closest('section')!.dispatchEvent(drop);
      } else {
        Object.defineProperty(input, 'files', { value: files });
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    expect(document.body.querySelector('.om-html-step2-source')).not.toBeNull();
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('create', expect.objectContaining({
      target: source === 'drop' ? 'html_drop_upload' : 'html_upload',
    }));
  });

  it('opens sign-in before guest writes, links the creator and expands comments from the card', async () => {
    const item = makeItem('orbit', 'Orbit', 'games', 'alice');
    const feed = makeFeedResponse([item], null, 1);
    feed.viewer.viewerId = 'guest';
    feed.suggestedAuthors = [{ authorId: 'alice', authorName: 'Alice', primaryCategory: 'games', itemCount: 1, totalLikes: 1 }];
    vi.spyOn(htmlCommunityClient, 'fetchFeed').mockResolvedValue(feed);
    vi.spyOn(htmlCommunityClient, 'fetchItem').mockResolvedValue({
      item, comments: [], related: [], viewer: { liked: false, bookmarked: false, reactions: [] },
    });
    const interact = vi.spyOn(htmlCommunityClient, 'interact').mockRejectedValue(new Error());
    const follow = vi.spyOn(htmlCommunityClient, 'updateFollows');
    const login = vi.fn();
    const unsubscribe = subscribeEntitlementModal(login);
    try {
      root = createRoot(container);
      await act(async () => {
        root!.render(<I18nProvider locale="en"><HtmlCommunityPage
          onRemixItem={() => {}} onOpenProfile={() => {}} onOpenMcp={() => {}} /></I18nProvider>);
      });
      expect(container.querySelector('.om-html-card-author')?.getAttribute('href')).toBe('/html-explore?author=alice');
      for (const selector of ['[data-kind="like"]', '.om-html-bookmark-btn', '.om-html-follow-btn']) {
        await act(async () => container.querySelector<HTMLElement>(selector)!.click());
      }
      expect(login).toHaveBeenCalledTimes(3);
      expect(interact).not.toHaveBeenCalled();
      expect(follow).not.toHaveBeenCalled();
      await act(async () => container.querySelector<HTMLElement>('[data-kind="comment"]')!.click());
      expect(document.querySelector('.om-html-detail-aside')).not.toBeNull();
    } finally {
      unsubscribe();
    }
  });

  it('links the sidebar avatar and name to the same localized creator as the card, separately from Follow', async () => {
    const authorId = 'a/b & 林';
    const feed = makeFeedResponse([makeItem('orbit', 'Orbit', 'games', authorId)], null, 1);
    feed.suggestedAuthors = [{ authorId, authorName: 'Alice', primaryCategory: 'games', itemCount: 1, totalLikes: 1 }];
    vi.spyOn(htmlCommunityClient, 'fetchFeed').mockResolvedValue(feed);
    root = createRoot(container);
    await act(async () => {
      root!.render(<I18nProvider initialLocale="zh-CN"><HtmlCommunityPage
        onRemixItem={() => {}} onOpenProfile={() => {}} onOpenMcp={() => {}} /></I18nProvider>);
    });

    const row = container.querySelector('.om-html-author-row')!;
    const link = row.querySelector<HTMLAnchorElement>('a[href]')!;
    expect(link).not.toBeNull();
    expect(link.getAttribute('href')).toBe('/zh/html-explore?author=a%2Fb%20%26%20%E6%9E%97');
    expect(link.getAttribute('href')).toBe(container.querySelector('.om-html-card-author')?.getAttribute('href'));
    expect(link.querySelector('.om-html-avatar-wrap')).not.toBeNull();
    expect(link.textContent).toContain('Alice');
    link.focus();
    expect(document.activeElement).toBe(link);
    expect(row.querySelector('.om-html-follow-btn')!.closest('a')).toBeNull();
  });

  it('persists both follow and unfollow for categories, topics and creators across feed reloads', async () => {
    const feed = makeFeedResponse([makeItem('orbit', 'Orbit', 'games', 'alice')], null, 1);
    feed.suggestedAuthors = [{ authorId: 'alice', authorName: 'Alice', primaryCategory: 'games', itemCount: 1, totalLikes: 1 }];
    vi.spyOn(htmlCommunityClient, 'fetchFeed').mockImplementation(async () => structuredClone(feed));
    const update = vi.spyOn(htmlCommunityClient, 'updateFollows').mockImplementation(async patch => {
      const follows = feed.viewer.follows;
      if (patch.category) follows.categories = patch.on ? [patch.category] : [];
      if (patch.topic) follows.topics = patch.on ? [patch.topic] : [];
      if (patch.authorId) follows.authors = patch.on ? [patch.authorId] : [];
      return { follows: structuredClone(follows) };
    });
    const click = async (selector: string) => {
      await act(async () => {
        container.querySelector<HTMLButtonElement>(selector)!.click();
        await flushMicrotasks();
      });
    };
    root = createRoot(container);
    const render = async (key: string) => {
      await act(async () => {
        root!.render(<I18nProvider locale="en"><HtmlCommunityPage key={key} initialTopic="html5"
          onRemixItem={() => {}} onOpenProfile={() => {}} onOpenMcp={() => {}} /></I18nProvider>);
        await flushMicrotasks();
      });
      await click('.om-html-cat-chip[data-category="games"]');
    };
    for (const on of [true, false]) {
      await render(String(on));
      await click('.om-html-filter-pill[data-kind="category"]');
      await click('.om-html-filter-pill[data-kind="topic"]');
      await click('.om-html-follow-btn');
      expect(update.mock.calls.slice(-3)).toEqual([[{ category: 'games', on }], [{ topic: 'html5', on }], [{ authorId: 'alice', on }]]);
    }
    await render('reloaded');
    expect(container.querySelector('.om-html-filter-pill[data-active], .om-html-follow-btn[data-following]')).toBeNull();
  });

  function findSentinelObserver(): RecordedObserver | undefined {
    return [...observers].reverse().find(rec =>
      !rec.disconnected && rec.targets.some(target => target.classList.contains('om-html-feed-sentinel')),
    );
  }

  const followTargets = [
    ['.om-html-follow-btn', { authorId: 'alice' }],
    ['.om-html-filter-pill[data-kind="topic"]', { topic: 'slides' }],
    ['.om-html-filter-pill[data-kind="category"]', { category: 'decks-reports' }],
  ] as const;

  async function renderFollows() {
    const notify = vi.fn();
    const feed = makeFeedResponse([makeItem('s1', 'Deck', 'decks-reports', 'alice')], null);
    feed.suggestedAuthors = [{ authorId: 'alice', authorName: 'Alice', itemCount: 1, totalLikes: 0, primaryCategory: 'decks-reports' }];
    const followed: typeof feed.viewer.follows = { categories: ['decks-reports'], topics: ['slides'], authors: ['alice'] };
    let follows = followed;
    vi.spyOn(htmlCommunityClient, 'fetchFeed').mockImplementation(async () => ({
      ...feed, viewer: { ...feed.viewer, follows },
    }));
    const update = vi.spyOn(htmlCommunityClient, 'updateFollows').mockImplementation(async ({ on, category, topic, authorId }) => {
      if (category) follows = { ...follows, categories: on ? [category] : [] };
      if (topic) follows = { ...follows, topics: on ? [topic] : [] };
      if (authorId) follows = { ...follows, authors: on ? [authorId] : [] };
      return { follows };
    });
    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityPage initialTopic="slides" onNotify={notify} onRemixItem={() => {}} onOpenProfile={() => {}} onOpenMcp={() => {}} />
        </I18nProvider>,
      );
    });
    const category = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-html-cat-chip'))
      .find(btn => btn.textContent?.includes('Decks & Reports'))!;
    await act(async () => { category.click(); });
    const click = async (selector: string) => {
      await act(async () => { container.querySelector<HTMLButtonElement>(selector)!.click(); });
    };
    return { click, update, notify, feed, followed, empty: feed.viewer.follows };
  }

  it.each(followTargets)('explicitly removes and restores a follow through %s', async (selector, target) => {
    const { click, update } = await renderFollows();
    for (const on of [false, true]) {
      await click(selector);
      expect(update).toHaveBeenLastCalledWith({ ...target, on });
    }
  });

  it.each(followTargets)('serializes rapid changes and preserves the last click through %s', async (selector, target) => {
    const { update, click, followed, empty } = await renderFollows();
    const first = createDeferred<{ follows: typeof followed }>();
    update.mockReturnValueOnce(first.promise);
    await click(selector);
    await click(selector);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ ...target, on: false });
    await act(async () => { first.resolve({ follows: empty }); });
    expect(update).toHaveBeenNthCalledWith(2, { ...target, on: true });
    await click(selector);
    expect(update).toHaveBeenNthCalledWith(3, { ...target, on: false });
  });

  it('discards pending follows and restores confirmed state on 401 before prompting once', async () => {
    const { update, click, followed, notify } = await renderFollows();
    const first = createDeferred<{ follows: typeof followed }>();
    update.mockReturnValueOnce(first.promise);
    const login = vi.fn();
    const unsubscribe = subscribeEntitlementModal(login);
    try {
      await click(followTargets[0][0]);
      await click(followTargets[1][0]);
      await act(async () => first.reject(new HtmlCommunityApiError('Unauthorized', 401, 'UNAUTHORIZED')));
      expect(update).toHaveBeenCalledTimes(1);
      expect(login).toHaveBeenCalledTimes(1);
      expect(notify).not.toHaveBeenCalled();
      await click(followTargets[1][0]);
      expect(update).toHaveBeenLastCalledWith({ ...followTargets[1][1], on: false });
    } finally {
      unsubscribe();
    }
  });

  it('keeps a confirmed follow when an older feed refresh arrives later', async () => {
    const { click, update, feed, followed } = await renderFollows();
    const refresh = createDeferred<HtmlCommunityFeedResponse>();
    vi.mocked(htmlCommunityClient.fetchFeed).mockReturnValueOnce(refresh.promise);
    await click(followTargets[2][0]);
    await click(followTargets[1][0]);
    expect(update).toHaveBeenNthCalledWith(2, { topic: 'slides', on: false });
    await act(async () => {
      refresh.resolve({ ...feed, viewer: { ...feed.viewer, follows: { ...followed, categories: [] } } });
    });
    await click(followTargets[1][0]);
    expect(update).toHaveBeenNthCalledWith(3, { topic: 'slides', on: true });
  });

  it('reconciles a failed category change and keeps a queued topic change', async () => {
    const { update, click, followed, notify } = await renderFollows();
    const first = createDeferred<{ follows: typeof followed }>();
    const remote = { ...followed, categories: [] };
    const refresh = vi.spyOn(htmlCommunityClient, 'fetchProfile').mockResolvedValue({
      profile: { follows: remote },
    } as Awaited<ReturnType<typeof htmlCommunityClient.fetchProfile>>);
    update.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ follows: { ...remote, topics: [] } });
    await click(followTargets[2][0]);
    await click(followTargets[1][0]);
    await act(async () => { first.reject(new Error('Request failed')); });
    expect(refresh).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith('Could not update follows', 'error');
    expect(update).toHaveBeenNthCalledWith(2, { topic: 'slides', on: false });
    await click(followTargets[2][0]);
    expect(update).toHaveBeenNthCalledWith(3, { category: 'decks-reports', on: true });
  });

  it('restores the last confirmed follows when both the change and refresh fail', async () => {
    const { update, click, notify } = await renderFollows();
    vi.spyOn(htmlCommunityClient, 'fetchProfile').mockRejectedValue(new Error('Offline'));
    update.mockRejectedValueOnce(new Error('Offline'));
    await click(followTargets[0][0]);
    expect(notify).toHaveBeenCalledWith('Could not update follows', 'error');
    await click(followTargets[0][0]);
    expect(update).toHaveBeenNthCalledWith(2, { authorId: 'alice', on: false });
  });

  it('shows initial skeletons, attaches pane-relative lookahead, reserves append skeletons without shifting cards, and supports error retry', async () => {
    const page1 = [
      makeItem('p1-1', 'Alpha One', 'games', 'alice'),
      makeItem('p1-2', 'Alpha Two', 'web-apps', 'bob'),
      makeItem('p1-3', 'Alpha Three', 'decks-reports', 'carol'),
    ];
    const page2 = [
      makeItem('p2-1', 'Beta Four', 'tools-dashboards', 'dave'),
      makeItem('p2-2', 'Beta Five', 'motion-3d', 'eve'),
    ];

    const d1 = createDeferred<HtmlCommunityFeedResponse>();
    const d2Err = createDeferred<HtmlCommunityFeedResponse>();
    const d2Ok = createDeferred<HtmlCommunityFeedResponse>();

    const fetchMock = vi.spyOn(htmlCommunityClient, 'fetchFeed')
      .mockImplementationOnce(() => d1.promise)
      .mockImplementationOnce(() => d2Err.promise)
      .mockImplementationOnce(() => d2Ok.promise);

    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityPage onRemixItem={() => {}} onOpenProfile={() => {}} onOpenMcp={() => {}} />
        </I18nProvider>,
      );
      await flushMicrotasks();
    });

    // Give .om-html-scroll a realistic clientHeight so lookahead scales with the pane.
    const scrollPane = container.querySelector<HTMLElement>('.om-html-scroll')!;
    Object.defineProperty(scrollPane, 'clientHeight', { configurable: true, value: 900 });

    // Initial cold load renders 3 spotlight skeletons, 6 main grid skeletons, and sidebar skeletons with no Load more button.
    expect(container.querySelectorAll('.om-html-spotlight-grid .om-html-card-skeleton').length).toBe(3);
    expect(container.querySelectorAll('.om-html-grid .om-html-card-skeleton').length).toBe(6);
    expect(container.querySelectorAll('.om-html-skeleton-hot-row').length).toBe(5);
    expect(container.querySelectorAll('.om-html-skeleton-topic-pill').length).toBe(10);
    expect(container.querySelectorAll('.om-html-skeleton-author-row').length).toBe(5);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();

    await act(async () => {
      d1.resolve(makeFeedResponse(page1, 'cursor-2', 5));
      await flushMicrotasks();
    });

    expect(container.querySelectorAll('.om-html-card-skeleton').length).toBe(0);
    const initialCards = Array.from(container.querySelectorAll<HTMLElement>('.om-html-grid .om-html-card'));
    expect(initialCards.length).toBe(3);
    expect(Array.from(container.querySelectorAll('button')).some(btn => btn.textContent?.trim() === 'Load more')).toBe(false);

    // IntersectionObserver uses the scrolling pane as root with positive lookahead bottom margin.
    const sentinelRec = findSentinelObserver();
    expect(sentinelRec).toBeDefined();
    expect(sentinelRec!.options?.root).toBe(scrollPane);
    expect(sentinelRec!.options?.rootMargin).toMatch(/^0px 0px \d+px 0px$/);

    // Triggering intersection once starts page 2 load and appends 3 inline skeletons without unmounting existing cards.
    await act(async () => {
      sentinelRec!.callback(
        [{ isIntersecting: true, target: sentinelRec!.targets[0]! } as IntersectionObserverEntry],
        sentinelRec!.instance,
      );
      await flushMicrotasks();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'cursor-2' }));
    expect(container.querySelectorAll('.om-html-grid .om-html-card-skeleton').length).toBe(3);

    const cardsDuringAppend = Array.from(container.querySelectorAll<HTMLElement>('.om-html-grid .om-html-card:not(.om-html-card-skeleton)'));
    expect(cardsDuringAppend).toEqual(initialCards);

    // Failing page 2 keeps existing cards anchored and presents an alert + focusable Retry button.
    await act(async () => {
      d2Err.reject(new Error('network timeout'));
      await flushMicrotasks();
    });

    expect(container.querySelectorAll('.om-html-card-skeleton').length).toBe(0);
    expect(Array.from(container.querySelectorAll<HTMLElement>('.om-html-grid .om-html-card'))).toEqual(initialCards);
    const errorBox = container.querySelector('.om-html-feed-error[role="alert"]');
    expect(errorBox).not.toBeNull();
    const retryBtn = errorBox!.querySelector<HTMLButtonElement>('button')!;
    expect(retryBtn.textContent?.trim()).toBe('Retry');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Clicking Retry fetches page 2, appends new cards cleanly, and shows end-of-feed status.
    await act(async () => {
      retryBtn.click();
      await flushMicrotasks();
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(container.querySelectorAll('.om-html-grid .om-html-card-skeleton').length).toBe(3);

    await act(async () => {
      d2Ok.resolve(makeFeedResponse(page2, null, 5));
      await flushMicrotasks();
    });

    const finalCards = Array.from(container.querySelectorAll<HTMLElement>('.om-html-grid .om-html-card'));
    expect(finalCards.length).toBe(5);
    expect(finalCards.slice(0, 3)).toEqual(initialCards);
    expect(container.querySelector('.om-html-feed-status')?.textContent).toContain('5 creations');
  });

  it('discards stale in-flight append responses when category changes mid-request', async () => {
    const page1 = [makeItem('f1', 'ForYou One', 'games', 'alice')];
    const stalePage2 = [makeItem('stale-2', 'Stale Append Item', 'games', 'alice')];
    const filteredPage1 = [makeItem('w1', 'Category Web One', 'web-apps', 'bob')];

    const dInitial = createDeferred<HtmlCommunityFeedResponse>();
    const dStaleAppend = createDeferred<HtmlCommunityFeedResponse>();
    const dFiltered = createDeferred<HtmlCommunityFeedResponse>();

    vi.spyOn(htmlCommunityClient, 'fetchFeed')
      .mockImplementationOnce(() => dInitial.promise)
      .mockImplementationOnce(() => dStaleAppend.promise)
      .mockImplementationOnce(() => dFiltered.promise);

    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityPage onRemixItem={() => {}} onOpenProfile={() => {}} onOpenMcp={() => {}} />
        </I18nProvider>,
      );
      await flushMicrotasks();
    });

    await act(async () => {
      dInitial.resolve(makeFeedResponse(page1, 'cursor-stale', 10));
      await flushMicrotasks();
    });

    const sentinelRec = findSentinelObserver()!;
    await act(async () => {
      sentinelRec.callback(
        [{ isIntersecting: true, target: sentinelRec.targets[0]! } as IntersectionObserverEntry],
        sentinelRec.instance,
      );
      await flushMicrotasks();
    });

    // Switch category while cursor-stale is still in flight.
    const webChip = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-html-cat-chip'))
      .find(btn => btn.textContent?.includes('Web & Mobile Apps'))!;
    expect(webChip).toBeDefined();

    await act(async () => {
      webChip.click();
      await flushMicrotasks();
    });

    // Switching category immediately shows filtered grid skeletons (6 cards, no spotlight skeleton).
    expect(container.querySelectorAll('.om-html-spotlight-grid .om-html-card-skeleton').length).toBe(0);
    expect(container.querySelectorAll('.om-html-grid .om-html-card-skeleton').length).toBe(6);

    await act(async () => {
      dStaleAppend.resolve(makeFeedResponse(stalePage2, null, 10));
      await flushMicrotasks();
    });

    await act(async () => {
      dFiltered.resolve(makeFeedResponse(filteredPage1, null, 1));
      await flushMicrotasks();
    });

    expect(container.querySelectorAll('.om-html-card-skeleton').length).toBe(0);

    const renderedTitles = Array.from(container.querySelectorAll('.om-html-card-title')).map(el => el.textContent);
    expect(renderedTitles).toEqual(['Category Web One']);
  });

  it('shows removable condition chips without duplicate reset buttons and highlights active sidebar topic', async () => {
    const slideItem: HtmlCommunityItem = {
      ...makeItem('s1', 'Deck Alpha', 'decks-reports', 'alice'),
      tags: ['slides', 'html5'],
    };
    const initialResp: HtmlCommunityFeedResponse = {
      ...makeFeedResponse([slideItem], null, 26),
      hotTopics: [
        { tag: 'slides', count: 26 },
        { tag: 'casual', count: 12 },
      ],
    };

    const fetchMock = vi.spyOn(htmlCommunityClient, 'fetchFeed').mockResolvedValue(initialResp);

    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityPage onRemixItem={() => {}} onOpenProfile={() => {}} onOpenMcp={() => {}} />
        </I18nProvider>,
      );
      await flushMicrotasks();
    });

    // No active filter bar at rest.
    expect(container.querySelector('.om-html-active-filters-shell')?.getAttribute('data-open')).toBeNull();

    // 1. Click #slides in Topics to Follow sidebar.
    const slidesSidebarBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-html-topic-pill'))
      .find(btn => btn.textContent?.includes('#slides'))!;
    expect(slidesSidebarBtn).toBeDefined();

    await act(async () => {
      slidesSidebarBtn.click();
      await flushMicrotasks();
    });

    expect(fetchMock).toHaveBeenLastCalledWith(expect.objectContaining({ topic: 'slides' }));
    expect(slidesSidebarBtn.getAttribute('data-active')).toBe('true');
    expect(slidesSidebarBtn.getAttribute('aria-pressed')).toBe('true');

    const activeBarShell = container.querySelector('.om-html-active-filters-shell');
    expect(activeBarShell?.getAttribute('data-open')).toBe('true');
    const topicChip = container.querySelector('.om-html-filter-chip[data-kind="topic"]');
    expect(topicChip).not.toBeNull();
    expect(topicChip?.textContent).toContain('#slides');
    expect(topicChip?.querySelector('button[aria-label="Clear topic"]')).not.toBeNull();
    expect(container.querySelector('.om-html-filter-count')?.textContent).toBe('26 works');

    // No separate "Clear topic" text button and no "Reset filters" when only 1 condition is active.
    const filterBarButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-html-active-filters button'));
    expect(filterBarButtons.some(btn => btn.textContent?.trim() === 'Clear topic')).toBe(false);
    expect(filterBarButtons.some(btn => btn.textContent?.includes('Reset filters'))).toBe(false);
    expect(filterBarButtons.some(btn => btn.textContent?.includes('Follow topic'))).toBe(true);

    // 2. Combine with a category click -> both chips and Reset filters appear.
    const decksCatBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-html-cat-chip'))
      .find(btn => btn.textContent?.includes('Decks & Reports'))!;
    await act(async () => {
      decksCatBtn.click();
      await flushMicrotasks();
    });

    expect(container.querySelector('.om-html-filter-chip[data-kind="category"]')?.textContent).toContain('Decks & Reports');
    expect(container.querySelector('.om-html-filter-chip[data-kind="topic"]')?.textContent).toContain('#slides');
    expect(container.querySelector('.om-html-filter-reset')?.textContent).toContain('Reset filters');

    // 3. Click inline remove on #slides -> only category remains and Reset filters hides again.
    const clearTopicBtn = container.querySelector<HTMLButtonElement>('.om-html-filter-chip[data-kind="topic"] button[aria-label="Clear topic"]')!;
    await act(async () => {
      clearTopicBtn.click();
      await flushMicrotasks();
    });

    expect(container.querySelector('.om-html-filter-chip[data-kind="topic"]')).toBeNull();
    expect(container.querySelector('.om-html-filter-chip[data-kind="category"]')).not.toBeNull();
    expect(container.querySelector('.om-html-filter-reset')).toBeNull();

    // 4. Click inline remove on category chip -> filter bar closes cleanly.
    const clearCategoryBtn = container.querySelector<HTMLButtonElement>('.om-html-filter-chip[data-kind="category"] button[aria-label="Clear category"]')!;
    await act(async () => {
      clearCategoryBtn.click();
      await flushMicrotasks();
    });

    expect(container.querySelector('.om-html-active-filters-shell')?.getAttribute('data-open')).toBeNull();
  });

  it('keeps category follow entry alongside topic and search chips above the workspace feed', async () => {
    const slideItem: HtmlCommunityItem = {
      ...makeItem('s1', 'Deck Alpha', 'decks-reports', 'alice'),
      tags: ['slides', 'html5'],
    };
    const initialResp: HtmlCommunityFeedResponse = {
      ...makeFeedResponse([slideItem], null, 26),
      hotTopics: [
        { tag: 'slides', count: 26 },
        { tag: 'casual', count: 12 },
      ],
    };

    const fetchMock = vi.spyOn(htmlCommunityClient, 'fetchFeed').mockResolvedValue(initialResp);

    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityPage workspaceRail onRemixItem={() => {}} onOpenProfile={() => {}} onOpenMcp={() => {}} />
        </I18nProvider>,
      );
      await flushMicrotasks();
    });

    // No active filter bar at rest.
    expect(container.querySelector('.om-html-active-filters-shell')?.getAttribute('data-open')).toBeNull();

    // 1. Click #slides in workspace topics.
    const slidesSidebarBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-html-topic-pill'))
      .find(btn => btn.textContent?.includes('#slides'))!;
    expect(slidesSidebarBtn).toBeDefined();

    await act(async () => {
      slidesSidebarBtn.click();
      await flushMicrotasks();
    });

    expect(fetchMock).toHaveBeenLastCalledWith(expect.objectContaining({ topic: 'slides' }));
    expect(slidesSidebarBtn.getAttribute('data-active')).toBe('true');
    expect(slidesSidebarBtn.getAttribute('aria-pressed')).toBe('true');

    const activeBarShell = container.querySelector('.om-html-active-filters-shell');
    expect(activeBarShell?.getAttribute('data-open')).toBe('true');
    const topicChip = container.querySelector('.om-html-filter-chip[data-kind="topic"]');
    expect(topicChip).not.toBeNull();
    expect(topicChip?.textContent).toContain('#slides');
    expect(topicChip?.querySelector('button[aria-label="Clear topic"]')).not.toBeNull();
    expect(container.querySelector('.om-html-filter-count')?.textContent).toBe('26 works');

    // No separate "Clear topic" text button and no "Reset filters" when only 1 condition is active.
    const filterBarButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-html-active-filters button'));
    expect(filterBarButtons.some(btn => btn.textContent?.trim() === 'Clear topic')).toBe(false);
    expect(filterBarButtons.some(btn => btn.textContent?.includes('Reset filters'))).toBe(false);
    expect(filterBarButtons.some(btn => btn.textContent?.includes('Follow topic'))).toBe(true);

    // 2. Selecting a category renders the category chip and Follow category action in the filter bar.
    const decksCatBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-html-cat-chip'))
      .find(btn => btn.textContent?.includes('Decks & Reports'))!;
    await act(async () => {
      decksCatBtn.click();
      await flushMicrotasks();
    });

    expect(container.querySelector('.om-html-filter-chip[data-kind="category"]')?.textContent).toContain('Decks & Reports');
    expect(
      Array.from(container.querySelectorAll<HTMLButtonElement>('.om-html-active-filters button'))
        .some(btn => btn.textContent?.includes('Follow category')),
    ).toBe(true);
    expect(container.querySelector('.om-html-filter-chip[data-kind="topic"]')?.textContent).toContain('#slides');

    // 3. Clearing both #slides and category closes the filter bar cleanly.
    const clearTopicBtn = container.querySelector<HTMLButtonElement>('.om-html-filter-chip[data-kind="topic"] button[aria-label="Clear topic"]')!;
    await act(async () => {
      clearTopicBtn.click();
      await flushMicrotasks();
    });
    expect(container.querySelector('.om-html-filter-chip[data-kind="topic"]')).toBeNull();
    expect(container.querySelector('.om-html-active-filters-shell')?.getAttribute('data-open')).toBe('true');

    const clearCategoryBtn = container.querySelector<HTMLButtonElement>('.om-html-filter-chip[data-kind="category"] button[aria-label="Clear category"]')!;
    await act(async () => {
      clearCategoryBtn.click();
      await flushMicrotasks();
    });

    expect(container.querySelector('.om-html-filter-chip[data-kind="category"]')).toBeNull();
    expect(container.querySelector('.om-html-active-filters-shell')?.getAttribute('data-open')).toBeNull();
  });

  it('temporarily hides the top navigation bar while scrolling down and restores it on upward scroll or near top', async () => {
    const items = Array.from({ length: 8 }, (_, idx) => makeItem(`scroll-${idx}`, `Work ${idx}`, 'games', `author-${idx}`));
    vi.spyOn(htmlCommunityClient, 'fetchFeed').mockResolvedValue(makeFeedResponse(items, null, items.length));

    let now = 1_000;
    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const flushRaf = () => {
      while (rafQueue.length > 0) {
        const cb = rafQueue.shift()!;
        cb(now);
      }
    };

    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityPage workspaceRail onRemixItem={() => {}} onOpenProfile={() => {}} onOpenMcp={() => {}} />
        </I18nProvider>,
      );
      await flushMicrotasks();
      flushRaf();
    });

    const scrollPane = container.querySelector<HTMLElement>('.om-html-scroll')!;
    Object.defineProperty(scrollPane, 'clientHeight', { value: 700, configurable: true });
    Object.defineProperty(scrollPane, 'scrollHeight', { value: 2400, configurable: true });
    expect(scrollPane.getAttribute('data-topnav-hidden')).toBeNull();

    // First scroll down past threshold hides the topnav.
    await act(async () => {
      scrollPane.scrollTop = 120;
      scrollPane.dispatchEvent(new Event('scroll'));
      flushRaf();
      await flushMicrotasks();
    });
    expect(scrollPane.getAttribute('data-topnav-hidden')).toBe('true');

    // Immediate upward jitter during transition lock does not bounce topnav back.
    await act(async () => {
      now += 100;
      scrollPane.scrollTop = 90;
      scrollPane.dispatchEvent(new Event('scroll'));
      flushRaf();
      await flushMicrotasks();
    });
    expect(scrollPane.getAttribute('data-topnav-hidden')).toBe('true');

    // Intentional upward scroll after lock window restores the topnav.
    await act(async () => {
      now += 400;
      scrollPane.scrollTop = 60;
      scrollPane.dispatchEvent(new Event('scroll'));
      flushRaf();
      await flushMicrotasks();
    });
    expect(scrollPane.getAttribute('data-topnav-hidden')).toBeNull();

    // Scrolling down again hides it, and scrolling back near top restores it immediately even inside lock window.
    await act(async () => {
      now += 400;
      scrollPane.scrollTop = 180;
      scrollPane.dispatchEvent(new Event('scroll'));
      flushRaf();
      await flushMicrotasks();
    });
    expect(scrollPane.getAttribute('data-topnav-hidden')).toBe('true');

    await act(async () => {
      now += 50;
      scrollPane.scrollTop = 0;
      scrollPane.dispatchEvent(new Event('scroll'));
      flushRaf();
      await flushMicrotasks();
    });
    expect(scrollPane.getAttribute('data-topnav-hidden')).toBeNull();
  });

  it('renders workspace sort tabs in the top spotlight header row without a collapsed sidebar dropdown', async () => {
    const items = Array.from({ length: 8 }, (_, idx) => makeItem(`sort-${idx}`, `Work ${idx}`, 'games', `author-${idx}`));
    const fetchMock = vi.spyOn(htmlCommunityClient, 'fetchFeed').mockResolvedValue(makeFeedResponse(items, null, items.length));

    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityPage workspaceRail onRemixItem={() => {}} onOpenProfile={() => {}} onOpenMcp={() => {}} />
        </I18nProvider>,
      );
      await flushMicrotasks();
    });

    // No collapsed sort dropdown in the sidebar dock.
    expect(container.querySelector('.om-html-dock .om-html-sort-trigger')).toBeNull();

    // All 4 sort options are expanded in the top header row using TabsSliding without the Community Spotlight heading.
    const mainHead = container.querySelector('.om-html-main-head');
    expect(mainHead).not.toBeNull();
    expect(mainHead?.querySelector('.om-html-section-title')).toBeNull();
    const sortTabs = Array.from(mainHead!.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(sortTabs.map(tab => tab.textContent?.trim())).toEqual(['For You', 'Trending', 'Latest', 'Following']);
    expect(sortTabs[0]?.getAttribute('aria-selected')).toBe('true');

    // Clicking "Trending" switches sort inline.
    await act(async () => {
      sortTabs[1]!.click();
      await flushMicrotasks();
    });
    expect(fetchMock).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'trending' }));
    expect(sortTabs[1]?.getAttribute('aria-selected')).toBe('true');
  });

  it.each([false, true])('keeps the hero and discovery controls specific to the entry (workspace %s)', async workspaceRail => {
    vi.spyOn(htmlCommunityClient, 'fetchFeed').mockResolvedValue(makeFeedResponse([
      makeItem('1', 'Orbit Game', 'games', 'alice'),
    ], null, 1));
    vi.spyOn(htmlCommunityClient, 'fetchWorkspaceProjects').mockResolvedValue({ projects: [] });
    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityPage workspaceRail={workspaceRail} onRemixItem={() => {}} onOpenProfile={() => {}} onOpenMcp={() => {}} />
        </I18nProvider>,
      );
      await flushMicrotasks();
    });

    expect(container.querySelectorAll('.om-html-dock-wrap')).toHaveLength(1);
    expect(container.querySelectorAll('.om-html-search-shell')).toHaveLength(1);
    if (workspaceRail) {
      expect(container.querySelector('.om-html-main > .om-html-dock-wrap[data-layout="horizontal"] + .om-html-main-head')).not.toBeNull();
      expect(container.querySelector('.om-html-dock > .om-html-search-shell:last-child')).not.toBeNull();
      expect(container.querySelector('.om-html-hero-drop-wrap')).not.toBeNull();
      expect(container.querySelector('.om-html-hero-actions, .om-html-seo-guide, .om-html-card-tags, .om-html-topic-wrap')).toBeNull();
    } else {
      expect(container.querySelector('.om-html-hub > .om-html-dock-wrap + .om-html-layout')).not.toBeNull();
      expect(container.querySelector('.om-html-dock-utils .om-html-sort-trigger')).not.toBeNull();
      expect(container.querySelector('.om-html-rail .om-html-topic-wrap')).not.toBeNull();
      expect(container.querySelector('.om-html-card-tags')).not.toBeNull();
      expect(container.querySelector('.om-html-seo-guide')).not.toBeNull();
      expect(container.querySelector('.om-html-hero-drop-wrap, .om-html-main-head')).toBeNull();
      await act(async () => { container.querySelector<HTMLButtonElement>('.om-html-hero-cta')!.click(); });
      expect(document.querySelector('[data-html-layout="standalone"] .om-html-upload-popup[data-step="1"]')).not.toBeNull();
    }
  });
});
