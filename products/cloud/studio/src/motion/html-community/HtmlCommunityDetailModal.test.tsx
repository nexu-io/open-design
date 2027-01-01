// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { apiUrl } from '../../../../shared/api-paths';
import type { HtmlCommunityCategory, HtmlCommunityComment, HtmlCommunityItem } from '../../../../shared/html-community';
import { ensureLocaleNamespaces, I18nProvider } from '../../i18n/I18n';
import { HtmlCommunityDetailModal } from './HtmlCommunityDetailModal';
import { HtmlCommunityLayout } from './htmlCommunityLayout';
import { subscribeEntitlementModal } from '../entitlementModalBus';
import { HtmlCommunityApiError, htmlCommunityClient } from './htmlCommunityClient';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeItem(id: string, title: string, category: HtmlCommunityCategory, authorId: string): HtmlCommunityItem {
  return {
    id,
    slug: `work-${id}`,
    title,
    description: `${title} description`,
    category,
    tags: [category, 'interactive', 'showcase', 'webgl', 'canvas'],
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
    qualityScore: 84,
    createdAt: 1_750_000_000_000,
    updatedAt: 1_750_000_000_000,
    publishedAt: 1_750_000_000_000,
    stats: {
      views: 100,
      plays: 20,
      likes: 15,
      remixes: 3,
      comments: 1,
      shares: 1,
      reactions: { love: 2 },
    },
  };
}

const SAMPLE_ITEMS: HtmlCommunityItem[] = [
  makeItem('item-1', 'Orbital Synth', 'games', 'alice'),
  makeItem('item-2', 'Editorial Matrix', 'web-apps', 'bob'),
  makeItem('item-3', 'Launch Metrics Deck', 'decks-reports', 'carol'),
];

const SAMPLE_COMMENT: HtmlCommunityComment = {
  id: 'comment-1',
  itemId: 'item-1',
  authorId: 'bob',
  authorName: 'Bob',
  authorHandle: '@bob',
  body: 'Clean layout!',
  parentId: null,
  createdAt: 1_750_000_100_000,
};

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

describe('HtmlCommunityDetailModal', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let originalInnerWidth: number;

  beforeEach(() => {
    originalInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 1440,
    });
    container = document.createElement('div');
    document.body.appendChild(container);

    vi.spyOn(htmlCommunityClient, 'fetchItem').mockImplementation(async (id: string) => {
      const found = SAMPLE_ITEMS.find(item => item.id === id || item.slug === id)!;
      return {
        item: found,
        comments: found.id === 'item-1' ? [SAMPLE_COMMENT] : [],
        related: SAMPLE_ITEMS.filter(item => item.id !== found.id),
        viewer: { liked: false, bookmarked: false, reactions: [] },
      };
    });

    vi.spyOn(htmlCommunityClient, 'fetchFeed').mockResolvedValue({
      items: SAMPLE_ITEMS,
      nextCursor: null,
      totalCount: SAMPLE_ITEMS.length,
      categoryCounts: { all: 3, games: 1, 'web-apps': 1, 'decks-reports': 1, 'tools-dashboards': 0, 'motion-3d': 0, other: 0 },
      trendingTopics: [],
    });

    vi.spyOn(htmlCommunityClient, 'interact').mockImplementation(async (id: string) => {
      const found = SAMPLE_ITEMS.find(item => item.id === id || item.slug === id)!;
      return {
        item: found,
        viewer: {
          userId: 'viewer-1',
          displayName: 'Viewer',
          handle: '@viewer',
          bio: '',
          avatarUrl: null,
          coverUrl: null,
          coverPreset: 'obsidian-grid',
          website: null,
          createdAt: 1_750_000_000_000,
          updatedAt: 1_750_000_000_000,
          followingCategories: [],
          followingTopics: [],
          followingAuthorIds: [],
          likedItemIds: [],
          bookmarkedItemIds: [],
          reactionsByItem: {},
          recentCategoryHistory: [],
        },
      };
    });
  });

  it('opens private HTML in an isolated tab without embedding the share URL', async () => {
    const item = {
      ...SAMPLE_ITEMS[0]!, id: 'sub-private', visibility: 'private' as const, snapshotRevision: 'first', entryPath: 'index.html',
      preflight: { ok: true, warnings: [], autoScore: 90, checkedAt: 1, fileCount: 1, totalBytes: 9 },
    };
    vi.mocked(htmlCommunityClient.fetchItem).mockResolvedValueOnce({
      item, comments: [], related: [], viewer: { liked: false, bookmarked: false, reactions: [] },
    });
    const url = 'https://preview.example.org/html-review#example';
    const issue = vi.spyOn(htmlCommunityClient, 'createAuthorPreview').mockResolvedValue({ url });
    const tab = { opener: window, location: { replace: vi.fn() } };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    await act(async () => {
      root = createRoot(container);
      root.render(<I18nProvider initialLocale="en"><HtmlCommunityDetailModal openComments
        itemId={item.id} poolItems={[item]} onClose={() => {}} onRemix={() => {}}
        onItemUpdated={() => {}} onSelectTopic={() => {}} /></I18nProvider>);
    });
    expect(document.querySelector('.om-html-detail-iframe')).toBeNull();
    expect(document.querySelector('[aria-label="Copy link"], a[href*="/intent/tweet"]')).toBeNull();
    expect(issue).not.toHaveBeenCalled();
    await act(async () => document.querySelector<HTMLButtonElement>('.om-html-detail-external button')!.click());
    expect(issue).toHaveBeenCalledWith(item.id);
    expect(tab.opener).toBeNull();
    expect(tab.location.replace).toHaveBeenCalledWith(url);
    expect(document.body.innerHTML).not.toContain(url);
  });

  it('keeps the original address of a private submission without uploaded files', async () => {
    const url = 'https://works.example.org/garden';
    const item = { ...SAMPLE_ITEMS[0]!, id: 'sub-link', visibility: 'private' as const, shareUrl: url, previewUrl: url };
    vi.mocked(htmlCommunityClient.fetchItem).mockResolvedValueOnce({
      item, comments: [], related: [], viewer: { liked: false, bookmarked: false, reactions: [] },
    });
    const issue = vi.spyOn(htmlCommunityClient, 'createAuthorPreview');
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await act(async () => {
      root = createRoot(container);
      root.render(<I18nProvider initialLocale="en"><HtmlCommunityDetailModal openComments
        itemId={item.id} poolItems={[item]} onClose={() => {}} onRemix={() => {}}
        onItemUpdated={() => {}} onSelectTopic={() => {}} /></I18nProvider>);
    });
    const click = async (label: string) => {
      const node = [...document.querySelectorAll<HTMLElement>('button,a,[role="menuitem"]')]
        .find(el => el.textContent?.trim() === label || el.getAttribute('aria-label') === label);
      expect(node, label).toBeTruthy();
      await act(async () => node!.click());
    };
    await click('More actions');
    await click('Open tab');
    expect(issue).not.toHaveBeenCalled();
    expect(open.mock.calls[0]?.[0]).toBe(url);
    expect(document.querySelector('[aria-label="Copy link"]')).not.toBeNull();
  });

  it('opens Excalidraw outside the stage with its cover and a localized link', async () => {
    await ensureLocaleNamespaces('zh-CN', ['core']);
    const url = 'https://excalidraw.com/';
    const item: HtmlCommunityItem = {
      ...SAMPLE_ITEMS[0]!, slug: 'excalidraw-whiteboard', sourceKind: 'open-source',
      previewUrl: url, shareUrl: url, coverUrl: '/whiteboard.webp',
    };
    vi.mocked(htmlCommunityClient.fetchItem).mockResolvedValueOnce({
      item, comments: [], related: [], viewer: { liked: false, bookmarked: false, reactions: [] },
    });
    await act(async () => {
      root = createRoot(container);
      root.render(<I18nProvider initialLocale="zh-CN"><HtmlCommunityDetailModal
        itemId={item.id} poolItems={[item]} onClose={() => {}} onRemix={() => {}}
        onItemUpdated={() => {}} onSelectTopic={() => {}} /></I18nProvider>);
    });
    expect(document.querySelector('.om-html-detail-iframe, .om-html-detail-loader')).toBeNull();
    expect(document.querySelector('.om-html-detail-external-cover')?.getAttribute('src')).toBe(item.coverUrl);
    const link = document.querySelector<HTMLAnchorElement>('.om-html-detail-external a');
    expect(link?.textContent).toBe('在新窗口打开');
    expect(link?.href).toBe(url);
    expect(link?.target).toBe('_blank');
    expect(link?.rel).toBe('noopener noreferrer');
  });

  it('localizes the Chinese FAQ heading and remix action', async () => {
    await ensureLocaleNamespaces('zh-CN', ['core']);
    await act(async () => {
      root = createRoot(container);
      root.render(<I18nProvider initialLocale="zh-CN"><HtmlCommunityDetailModal openComments
        itemId="item-1" poolItems={SAMPLE_ITEMS} onClose={() => {}} onRemix={() => {}}
        onItemUpdated={() => {}} onSelectTopic={() => {}} /></I18nProvider>);
    });
    expect(document.querySelector('[data-action="share"]')).toBeNull();
    expect(document.querySelector('.om-html-detail-share-row a[href^="https://x.com/intent/tweet"]')).not.toBeNull();
    const copy = document.querySelector('.om-html-detail-seo-fold')?.textContent;
    expect(copy).toContain('作品介绍与常见问题');
    expect(copy).toContain('做同款');
    expect(copy).not.toContain('Remix');
  });

  it('shares the localized Explore page of a published external work on X', async () => {
    await ensureLocaleNamespaces('zh-CN', ['core']);
    const url = 'https://excalidraw.com/';
    const item: HtmlCommunityItem = { ...SAMPLE_ITEMS[0]!, slug: 'excalidraw-whiteboard', previewUrl: url, shareUrl: url };
    for (const [current, expected] of [
      [item, `${window.location.origin}/zh/html-explore/excalidraw-whiteboard`],
      // An unreviewed work has no public Explore page yet, so its own link is the only one that opens.
      [{ ...item, moderationStatus: 'pending' as const }, url],
    ] as const) {
      vi.mocked(htmlCommunityClient.fetchItem).mockResolvedValueOnce({
        item: current, comments: [], related: [], viewer: { liked: false, bookmarked: false, reactions: [] },
      });
      const mounted = createRoot(container);
      await act(async () => {
        mounted.render(<I18nProvider initialLocale="zh-CN"><HtmlCommunityDetailModal openComments
          itemId={item.id} poolItems={[current]} onClose={() => {}} onRemix={() => {}}
          onItemUpdated={() => {}} onSelectTopic={() => {}} /></I18nProvider>);
      });
      const share = new URL(document.querySelector<HTMLAnchorElement>('a[href*="/intent/tweet"]')!.href);
      expect(share.searchParams.get('url')).toBe(expected);
      expect(share.searchParams.get('text')).toBe('在 OpenDesign Explore 看看“Orbital Synth”');
      expect(document.querySelector('[aria-label="Mobile view"]')).toBeNull();
      await act(async () => { mounted.unmount(); });
    }
  });

  it('shows a posted reply to another reply in the original thread', async () => {
    const reply = { ...SAMPLE_COMMENT, id: 'reply', parentId: SAMPLE_COMMENT.id, body: 'Agreed' };
    const nested = { ...reply, id: 'nested', parentId: reply.id, body: 'Thank you' };
    vi.mocked(htmlCommunityClient.fetchItem).mockResolvedValueOnce({
      item: SAMPLE_ITEMS[0]!, comments: [SAMPLE_COMMENT, reply], related: [],
      viewer: { liked: false, bookmarked: false, reactions: [] },
    });
    const post = vi.spyOn(htmlCommunityClient, 'addComment').mockResolvedValue({
      comment: nested, comments: [SAMPLE_COMMENT, reply, nested],
    });
    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityDetailModal
            itemId="item-1" poolItems={SAMPLE_ITEMS} onClose={() => {}} onRemix={() => {}}
            onItemUpdated={() => {}} onSelectTopic={() => {}}
          />
        </I18nProvider>,
      );
    });
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-action="comments"] button')!.click(); });
    await act(async () => { document.querySelector<HTMLButtonElement>('.om-html-comment-reply .om-html-detail-reply-btn')!.click(); });
    const input = document.querySelector<HTMLInputElement>('.om-html-detail-comment-input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, nested.body);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(post).toHaveBeenCalledWith('item-1', { body: nested.body, parentId: reply.id });
    expect(Array.from(document.querySelectorAll('.om-html-comment-reply .om-html-detail-comment-body'), el => el.textContent))
      .toEqual([reply.body, nested.body]);
  });

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
      root = null;
    });
    container.remove();
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
    vi.restoreAllMocks();
  });

  it.each([true, false])('retains history across recommendations with the initial item in the feed: %s', async inFeed => {
    const first = SAMPLE_ITEMS[0]!;
    const pool = inFeed ? [first] : [];
    vi.mocked(htmlCommunityClient.fetchFeed).mockResolvedValue({
      items: pool, nextCursor: null, totalCount: pool.length, categoryCounts: { all: pool.length }, trendingTopics: [],
    });
    function Harness() {
      const [activeId, setActiveId] = useState(first.slug);
      return (
        <I18nProvider locale="en">
          <HtmlCommunityDetailModal
            itemId={activeId} poolItems={pool} onSelectItem={setActiveId}
            onClose={() => {}} onRemix={() => {}} onItemUpdated={() => {}} onSelectTopic={() => {}}
          />
        </I18nProvider>
      );
    }
    await act(async () => {
      root = createRoot(container);
      root.render(<Harness />);
    });
    const title = () => document.querySelector('.om-html-detail-bar-title')?.textContent;
    const move = async (action: 'previous' | 'next') => {
      const button = document.querySelector<HTMLButtonElement>(`[data-action="${action}"] button`)!;
      expect(button.disabled).toBe(false);
      await act(async () => { button.click(); });
    };
    expect(title()).toBe(first.title);
    await move('next');
    const secondTitle = title();
    expect(SAMPLE_ITEMS.slice(1).map(entry => entry.title)).toContain(secondTitle);
    await move('previous');
    expect(title()).toBe(first.title);
    expect(htmlCommunityClient.fetchItem).toHaveBeenLastCalledWith(first.slug);
    await move('next');
    expect(title()).toBe(secondTitle);
    await move('previous');
    expect(title()).toBe(first.title);
  });

  it('keeps failed engagement unselected and retains the comment draft after session expiry', async () => {
    const login = vi.fn();
    const unsubscribe = subscribeEntitlementModal(login);
    const denied = new HtmlCommunityApiError('Request failed (401)', 401, 'UNAUTHORIZED');
    vi.mocked(htmlCommunityClient.interact).mockRejectedValue(denied);
    vi.spyOn(htmlCommunityClient, 'addComment').mockRejectedValue(denied);
    try {
      await act(async () => {
        root = createRoot(container);
        root.render(<I18nProvider locale="en"><HtmlCommunityDetailModal itemId="item-1" openComments
          poolItems={SAMPLE_ITEMS} onClose={() => {}} onRemix={() => {}} onItemUpdated={() => {}}
          onSelectTopic={() => {}} /></I18nProvider>);
      });
      for (const selector of ['[data-action="like"] button', '.om-html-detail-aside [aria-label="Save"]']) {
        const button = document.querySelector<HTMLElement>(selector)!;
        await act(async () => button.click());
        expect(button.getAttribute('aria-pressed')).toBe('false');
      }
      const input = document.querySelector<HTMLInputElement>('.om-html-detail-comment-input')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'draft');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => document.querySelector<HTMLElement>('.om-html-detail-comment-post')!.click());
      expect(login).toHaveBeenCalledTimes(3);
      expect(input.value).toBe('draft');
    } finally {
      unsubscribe();
    }
  });

  it('supports up/down & random feed switching, Alt+Arrow shortcuts, wheel cooldown, and aside toggle', async () => {
    const opened: string[] = [];
    function Harness() {
      const [activeId, setActiveId] = useState<string | null>(SAMPLE_ITEMS[0]!.slug);
      return (
        <I18nProvider locale="en">
          <HtmlCommunityDetailModal
            itemId={activeId}
            poolItems={SAMPLE_ITEMS}
            onSelectItem={id => { opened.push(id); setActiveId(id); }}
            onClose={() => setActiveId(null)}
            onRemix={() => {}}
            onItemUpdated={() => {}}
            onSelectTopic={() => {}}
          />
        </I18nProvider>
      );
    }

    await act(async () => {
      root = createRoot(container);
      root.render(<Harness />);
      await flushMicrotasks();
    });

    expect(document.body.querySelector('.om-html-detail-popup')).not.toBeNull();
    expect(document.body.querySelector('.om-html-detail-stage')).not.toBeNull();
    expect(document.body.querySelector('.om-html-detail-rail')).not.toBeNull();
    expect(document.body.querySelector('.om-html-detail-aside')).toBeNull();

    const getTitle = () => document.body.querySelector('.om-html-detail-bar-title')?.textContent ?? '';
    const prevBtn = () => document.body.querySelector<HTMLButtonElement>('[data-action="previous"] button')!;
    const nextBtn = () => document.body.querySelector<HTMLButtonElement>('[data-action="next"] button')!;
    const randomBtn = () => document.body.querySelector<HTMLButtonElement>('[data-action="random"] button')!;
    const commentsBtn = () => document.body.querySelector<HTMLButtonElement>('[data-action="comments"] button')!;

    expect(getTitle()).toBe('Orbital Synth');
    expect(prevBtn().disabled).toBe(true);

    // Click Next item -> advances and enables Previous without forcing the drawer open.
    await act(async () => {
      nextBtn().click();
      await flushMicrotasks();
    });
    const afterNext = getTitle();
    expect(afterNext).not.toBe('Orbital Synth');
    expect(opened).toEqual([SAMPLE_ITEMS.find(item => item.title === afterNext)!.slug]);
    expect(prevBtn().disabled).toBe(false);
    expect(document.body.querySelector('.om-html-detail-aside')).toBeNull();

    await act(async () => { prevBtn().click(); });
    expect(getTitle()).toBe('Orbital Synth');
    expect(htmlCommunityClient.fetchItem).toHaveBeenLastCalledWith(SAMPLE_ITEMS[0]!.slug);
    await act(async () => { nextBtn().click(); });
    expect(getTitle()).toBe(afterNext);

    // Click Random pick -> navigates to a distinct item.
    await act(async () => {
      randomBtn().click();
      await flushMicrotasks();
    });
    const afterRandom = getTitle();
    expect(afterRandom).not.toBe(afterNext);

    // Click Previous item -> restores exact item before Random pick.
    await act(async () => {
      prevBtn().click();
      await flushMicrotasks();
    });
    expect(getTitle()).toBe(afterNext);

    // Plain ArrowDown must NOT switch items inside interactive preview modal.
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await flushMicrotasks();
    });
    expect(getTitle()).toBe(afterNext);

    // Alt+ArrowDown advances forward and Alt+ArrowUp returns cleanly via capture listener.
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }));
      await flushMicrotasks();
    });
    expect(getTitle()).toBe(afterRandom);

    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true }));
      await flushMicrotasks();
    });
    expect(getTitle()).toBe(afterNext);

    // Rail wheel switching advances once, then suppresses a second rapid wheel event during cooldown.
    const rail = document.body.querySelector('.om-html-detail-rail')!;
    await act(async () => {
      rail.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true }));
      await flushMicrotasks();
    });
    const afterWheelOnce = getTitle();
    expect(afterWheelOnce).toBe(afterRandom);

    await act(async () => {
      rail.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true }));
      await flushMicrotasks();
    });
    expect(getTitle()).toBe(afterWheelOnce);

    // Navigate back to item-1 before verifying progressive disclosure inside the drawer.
    while (getTitle() !== 'Orbital Synth') {
      await act(async () => {
        prevBtn().click();
        await flushMicrotasks();
      });
    }

    // Clicking rail comments button opens the Details & Comments overlay sheet.
    await act(async () => {
      commentsBtn().click();
      await flushMicrotasks();
    });
    const aside = document.body.querySelector('.om-html-detail-aside');
    expect(aside).not.toBeNull();
    expect(aside?.querySelector('.om-html-detail-aside-title')?.textContent).toBe('Orbital Synth');

    // Only non-zero reactions render inline (love: 2), not all 6 reaction options.
    const inlineReactions = aside!.querySelectorAll('.om-html-detail-react-pill');
    expect(inlineReactions.length).toBe(1);
    expect(inlineReactions[0]?.textContent).toContain('2');

    // Clicking the + add-reaction button opens the popover containing all 6 reaction options.
    const addReactionBtn = aside!.querySelector<HTMLButtonElement>('.om-html-detail-react-add')!;
    await act(async () => {
      addReactionBtn.click();
      await flushMicrotasks();
    });
    expect(document.body.querySelectorAll('.om-html-detail-react-grid .om-html-detail-react-option').length).toBe(6);

    // Only 3 tags show initially with a +2 toggle that reveals all 5 tags on click.
    expect(aside!.querySelectorAll('.om-html-detail-tags .om-html-topic-pill').length).toBe(3);
    const tagToggle = aside!.querySelector<HTMLButtonElement>('.om-html-detail-tag-toggle')!;
    expect(tagToggle.textContent).toBe('+2');
    await act(async () => {
      tagToggle.click();
      await flushMicrotasks();
    });
    expect(aside!.querySelectorAll('.om-html-detail-tags .om-html-topic-pill').length).toBe(5);

    // The rail remains accessible and closes the docked comments without closing the modal.
    await act(async () => {
      commentsBtn().click();
      await flushMicrotasks();
    });
    expect(document.body.querySelector('.om-html-detail-aside')).toBeNull();
    expect(document.body.querySelector('.om-html-detail-popup')).not.toBeNull();

    // Clicking the bar title trigger re-opens the overlay sheet and toggles cleanly.
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('.om-html-detail-title-btn')!.click();
      await flushMicrotasks();
    });
    expect(document.body.querySelector('.om-html-detail-aside')).not.toBeNull();
  });

  it('renders cover-first and cold-loading overlays cleanly without blank flashes, and shows slow-load recovery controls', async () => {
    let resolveItem!: (val: Awaited<ReturnType<typeof htmlCommunityClient.fetchItem>>) => void;
    const itemPromise = new Promise<Awaited<ReturnType<typeof htmlCommunityClient.fetchItem>>>(res => {
      resolveItem = res;
    });
    vi.spyOn(htmlCommunityClient, 'fetchItem').mockReturnValueOnce(itemPromise);
    vi.spyOn(htmlCommunityClient, 'fetchFeed').mockResolvedValueOnce({
      items: [],
      nextCursor: null,
      totalCount: 0,
      categoryCounts: { all: 0, games: 0, 'web-apps': 0, 'decks-reports': 0, 'tools-dashboards': 0, 'motion-3d': 0, other: 0 },
      trendingTopics: [],
    });

    // 1. Cold deep link (empty pool) shows branded stage loader + aside skeleton without a blank screen.
    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityDetailModal
            itemId="item-1"
            poolItems={[]}
            onClose={() => {}}
            onRemix={() => {}}
            onItemUpdated={() => {}}
            onSelectTopic={() => {}}
          />
        </I18nProvider>,
      );
      await flushMicrotasks();
    });

    expect(document.body.querySelector('.om-html-detail-loader[data-detail-loader="true"]')).not.toBeNull();

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[data-action="comments"] button')!.click();
      await flushMicrotasks();
    });
    expect(document.body.querySelector('.om-html-detail-aside-skeleton[aria-busy="true"]')).not.toBeNull();

    const loadedItem = { ...SAMPLE_ITEMS[0]!, previewUrl: 'https://example.com/demo.html' };
    await act(async () => {
      resolveItem({
        item: loadedItem,
        comments: [SAMPLE_COMMENT],
        related: SAMPLE_ITEMS.slice(1),
        viewer: { liked: false, bookmarked: false, reactions: [] },
      });
      await flushMicrotasks();
    });

    expect(document.body.querySelector('.om-html-detail-aside-skeleton')).toBeNull();
    expect(document.body.querySelector('.om-html-detail-loader[data-detail-loader="true"]')).not.toBeNull();

    const iframe = document.body.querySelector<HTMLIFrameElement>('iframe.om-html-detail-iframe')!;
    expect(iframe).not.toBeNull();
    expect(iframe.getAttribute('data-ready')).toBeNull();

    await act(async () => {
      iframe.dispatchEvent(new Event('load'));
      await flushMicrotasks();
    });
    expect(iframe.getAttribute('data-ready')).toBe('true');
    expect(document.body.querySelector('.om-html-detail-loader')?.getAttribute('data-hidden')).toBe('true');

    await act(async () => {
      root?.unmount();
      root = null;
    });

    // 2. Warm pool open with coverUrl renders optimistic cover + slow-load recovery before fetchItem finishes.
    vi.useFakeTimers();
    const slowPromise = new Promise<Awaited<ReturnType<typeof htmlCommunityClient.fetchItem>>>(() => {});
    vi.spyOn(htmlCommunityClient, 'fetchItem').mockReturnValueOnce(slowPromise);
    const coveredPool = [
      { ...SAMPLE_ITEMS[0]!, previewUrl: 'https://example.com/game.html', coverUrl: apiUrl('games/tower-stack-3d/play/cover.webp') },
      ...SAMPLE_ITEMS.slice(1),
    ];

    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityDetailModal
            itemId="item-1"
            poolItems={coveredPool}
            onClose={() => {}}
            onRemix={() => {}}
            onItemUpdated={() => {}}
            onSelectTopic={() => {}}
          />
        </I18nProvider>,
      );
      await flushMicrotasks();
    });

    const coverImg = document.body.querySelector<HTMLImageElement>('img.om-html-detail-loader-cover');
    expect(coverImg).not.toBeNull();
    expect(coverImg!.getAttribute('src')).toContain('cover.webp');
    const warmIframe = document.body.querySelector<HTMLIFrameElement>('iframe.om-html-detail-iframe')!;
    expect(warmIframe).not.toBeNull();
    expect(warmIframe.getAttribute('data-ready')).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(5200);
    });
    const pill = document.body.querySelector('.om-html-detail-loader-pill[data-slow="true"]');
    expect(pill).not.toBeNull();
    expect(pill!.textContent).toContain('Taking longer than expected');
    const actionButtons = Array.from(pill!.querySelectorAll<HTMLButtonElement>('.om-html-detail-loader-action'));
    expect(actionButtons.map(b => b.textContent)).toEqual(['Retry', 'Open tab', 'Next item']);

    await act(async () => {
      actionButtons[0]!.click();
    });
    expect(document.body.querySelector('.om-html-detail-loader-pill[data-slow="true"]')).toBeNull();

    vi.useRealTimers();
  });

  it('keeps recovery controls when an external demo only loads the browser error page', async () => {
    const item: HtmlCommunityItem = {
      ...SAMPLE_ITEMS[0]!, title: 'Canvas Gauges', category: 'tools-dashboards', sourceKind: 'open-source',
      previewUrl: 'https://excalidraw.com/', shareUrl: 'https://excalidraw.com/',
      i18n: { 'zh-CN': { title: '画布仪表盘', description: '仪表盘组件' } },
    };
    vi.spyOn(htmlCommunityClient, 'fetchItem').mockReturnValue(new Promise(() => {}));
    const probe = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await ensureLocaleNamespaces('zh-CN', ['core']);
    const runtime = document.createElement('meta');
    runtime.content = 'cloud-diskless';
    document.head.append(runtime);
    window.history.replaceState(null, '', '/zh/html-explore/work-item-1');
    onTestFinished(() => { runtime.remove(); window.history.replaceState(null, '', '/'); });
    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <HtmlCommunityDetailModal itemId="item-1" poolItems={[item]} onClose={() => {}} onRemix={() => {}} onItemUpdated={() => {}} onSelectTopic={() => {}} />
        </I18nProvider>,
      );
      await flushMicrotasks();
    });
    expect(document.title).toBe('画布仪表盘 — 交互式 HTML 作品在线预览 | OpenDesign Explore');

    const load = async () => {
      await act(async () => {
        document.body.querySelector('iframe.om-html-detail-iframe')!.dispatchEvent(new Event('load'));
        await flushMicrotasks();
      });
    };
    await load();
    expect(probe).toHaveBeenCalledWith('https://excalidraw.com/', expect.objectContaining({ mode: 'no-cors', credentials: 'omit' }));
    expect(document.body.querySelector('iframe.om-html-detail-iframe')!.getAttribute('data-ready')).toBeNull();
    const pill = document.body.querySelector('.om-html-detail-loader-pill[data-slow="true"]')!;
    expect(pill.textContent).toContain('无法加载该作品。');

    // A hanging answer proves nothing, so the frame stays covered until the address responds.
    let answer!: (response: Response) => void;
    probe.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
    vi.useFakeTimers();
    await act(async () => {
      pill.querySelector<HTMLButtonElement>('.om-html-detail-loader-action')!.click();
      await flushMicrotasks();
    });
    await load();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    vi.useRealTimers();
    expect(document.body.querySelector('iframe.om-html-detail-iframe')!.getAttribute('data-ready')).toBeNull();
    expect(document.body.querySelector('.om-html-detail-loader-pill[data-slow="true"] .om-html-detail-loader-action')).not.toBeNull();
    await act(async () => { answer(new Response(null)); await flushMicrotasks(); });
    expect(document.body.querySelector('iframe.om-html-detail-iframe')!.getAttribute('data-ready')).toBe('true');
  });

  it.each([
    [new HtmlCommunityApiError('HTML creation not found', 404, 'NOT_FOUND'), '找不到该作品。'],
    [new HtmlCommunityApiError('HTML creation not found', 503, 'UNAVAILABLE'), '无法加载该作品。'],
    [new TypeError('Failed to fetch'), '无法加载该作品。'],
  ] as const)('localizes the failed deep link and removes empty details for %s', async (error, message) => {
    await ensureLocaleNamespaces('zh-CN', ['core']);
    vi.mocked(htmlCommunityClient.fetchItem).mockRejectedValueOnce(error);
    await act(async () => {
      root = createRoot(container);
      root.render(<I18nProvider initialLocale="zh-CN"><HtmlCommunityDetailModal openComments
        itemId="nonexistent-qa-slug-check" poolItems={SAMPLE_ITEMS} onClose={() => {}} onRemix={() => {}}
        onItemUpdated={() => {}} onSelectTopic={() => {}} /></I18nProvider>);
    });
    expect(document.querySelector('.om-html-detail-bar-title')?.textContent).toBe(message);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(message);
    expect(document.querySelector('.om-html-detail-loader, .om-html-detail-aside, [data-aside-open]')).toBeNull();
    expect(document.querySelector('.om-html-detail-title-btn, [data-action="comments"]')).toBeNull();
    await act(async () => { document.querySelector<HTMLButtonElement>('.om-html-detail-bar-right button')!.click(); });
    expect(document.querySelector('[role="menu"]')?.textContent).not.toContain('详情与评论');
  });

  it('does not keep an outdated feed preview after the detail endpoint returns 404', async () => {
    vi.mocked(htmlCommunityClient.fetchItem).mockRejectedValueOnce(
      new HtmlCommunityApiError('HTML creation not found', 404, 'NOT_FOUND'),
    );
    await act(async () => {
      root = createRoot(container);
      root.render(<I18nProvider locale="en"><HtmlCommunityDetailModal openComments
        itemId="item-1" poolItems={SAMPLE_ITEMS} onClose={() => {}} onRemix={() => {}}
        onItemUpdated={() => {}} onSelectTopic={() => {}} /></I18nProvider>);
    });
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Creation not found.');
    expect(document.querySelector('.om-html-detail-iframe, .om-html-detail-aside')).toBeNull();
  });

  it('shows a graceful recovery error state when fetchItem fails on a broken deep link', async () => {
    vi.spyOn(htmlCommunityClient, 'fetchItem').mockRejectedValueOnce(new Error('HTML item not found'));
    vi.spyOn(htmlCommunityClient, 'fetchFeed').mockResolvedValueOnce({
      items: [],
      nextCursor: null,
      total: 0,
      sort: 'for_you',
      categoryCounts: { all: 0, games: 0, 'web-apps': 0, 'decks-reports': 0, 'tools-dashboards': 0, 'motion-3d': 0, other: 0 },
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
    });
    const onClose = vi.fn();

    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityDetailModal
            itemId="missing-deep-link"
            poolItems={[]}
            onClose={onClose}
            onRemix={() => {}}
            onItemUpdated={() => {}}
            onSelectTopic={() => {}}
          />
        </I18nProvider>,
      );
      await flushMicrotasks();
    });

    const alertEl = document.body.querySelector('.om-html-detail-external[role="alert"]');
    expect(alertEl).not.toBeNull();
    expect(alertEl!.textContent).toContain('HTML item not found');
    expect(document.body.querySelector('.om-html-detail-loader[data-detail-loader="true"]')).toBeNull();

    const closeBtn = Array.from(alertEl!.querySelectorAll<HTMLButtonElement>('button')).find(
      btn => btn.textContent === 'Close',
    );
    expect(closeBtn).toBeDefined();
    await act(async () => {
      closeBtn!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('resolves direct deep links addressed by slug when item.id differs from item.slug and appends embed=1 to share previews', async () => {
    const unlistedBySlug: HtmlCommunityItem = {
      ...makeItem('sub-22921fae-294', 'E2E Smoke Widget', 'other', 'elian'),
      slug: 'e2e-smoke-widget-ae-294',
      visibility: 'unlisted',
      moderationStatus: 'none',
      showShareShell: true,
      shareUrl: 'https://preview.example.com/share/html/e2e-smoke-widget-ae-294/',
      previewUrl: 'https://preview.example.com/share/html/e2e-smoke-widget-ae-294/',
    };
    vi.spyOn(htmlCommunityClient, 'fetchItem').mockResolvedValueOnce({
      item: unlistedBySlug,
      comments: [{ ...SAMPLE_COMMENT, itemId: unlistedBySlug.id, body: 'Persisted pin note' }],
      related: [],
      viewer: { liked: false, bookmarked: false, reactions: [] },
    });

    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityDetailModal
            itemId="e2e-smoke-widget-ae-294"
            poolItems={[]}
            onClose={() => {}}
            onRemix={() => {}}
            onItemUpdated={() => {}}
            onSelectTopic={() => {}}
          />
        </I18nProvider>,
      );
      await flushMicrotasks();
    });

    expect(document.body.querySelector('.om-html-detail-bar-title')?.textContent).toBe('E2E Smoke Widget');
    const iframe = document.body.querySelector<HTMLIFrameElement>('iframe.om-html-detail-iframe');
    expect(iframe).not.toBeNull();
    expect(iframe!.getAttribute('src')).toBe('https://preview.example.com/share/html/e2e-smoke-widget-ae-294/?embed=1');

    const commentsBtn = document.body.querySelector<HTMLButtonElement>('[data-action="comments"] button')!;
    await act(async () => {
      commentsBtn.click();
      await flushMicrotasks();
    });
    expect(document.body.querySelector('.om-html-detail-aside')?.textContent).toContain('Persisted pin note');
    expect(document.body.textContent).not.toContain('Copy embed code');
  });

  it('opens a share popover from the rail button with share link input, copy link, and share on X', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider locale="en">
          <HtmlCommunityLayout.Provider value="workspace">
            <HtmlCommunityDetailModal
              itemId="item-1"
              poolItems={SAMPLE_ITEMS}
              onClose={() => {}}
              onRemix={() => {}}
              onItemUpdated={() => {}}
              onSelectTopic={() => {}}
            />
          </HtmlCommunityLayout.Provider>
        </I18nProvider>,
      );
      await flushMicrotasks();
    });

    const shareBtn = document.body.querySelector<HTMLButtonElement>('[data-action="share"] button');
    expect(shareBtn).not.toBeNull();
    expect(shareBtn!.disabled).toBe(false);

    await act(async () => {
      shareBtn!.click();
      await flushMicrotasks();
    });

    const popover = document.body.querySelector('.om-html-detail-share-popover');
    expect(popover).not.toBeNull();

    const urlInput = popover!.querySelector<HTMLInputElement>('.om-html-detail-share-url-input');
    expect(urlInput).not.toBeNull();
    expect(urlInput!.readOnly).toBe(true);
    expect(urlInput!.value).toBe('https://open-design.app/artifact/item-1?ref=alice');

    const copyBtn = popover!.querySelector<HTMLButtonElement>('.om-html-detail-share-copy-btn');
    expect(copyBtn).not.toBeNull();
    await act(async () => {
      copyBtn!.click();
      await flushMicrotasks();
    });
    expect(writeText).toHaveBeenCalledWith('https://open-design.app/artifact/item-1?ref=alice');
    expect(copyBtn!.textContent).toContain('Copied');

    // Cloud user-published items use strict frame-ancestors CSP and must not offer broken external embed snippets.
    expect(popover!.textContent).not.toContain('Copy embed code');

    const shareXLink = popover!.querySelector<HTMLAnchorElement>('a.om-html-detail-share-action-btn');
    expect(shareXLink).not.toBeNull();
    expect(shareXLink!.href).toContain('https://x.com/intent/tweet');
    const shareXParams = new URL(shareXLink!.href).searchParams;
    expect(shareXParams.get('url')).toBe(`${window.location.origin}/html-explore/work-item-1`);
    expect(shareXParams.get('text')).toBe('Check out "Orbital Synth" on OpenDesign Explore');

    // Close rail popover and verify the Details & Comments drawer merges share actions into its top action row.
    await act(async () => {
      shareBtn!.click();
      await flushMicrotasks();
    });
    const commentsBtn = document.body.querySelector<HTMLButtonElement>('[data-action="comments"] button')!;
    await act(async () => {
      commentsBtn.click();
      await flushMicrotasks();
    });
    const aside = document.body.querySelector('.om-html-detail-aside');
    expect(aside).not.toBeNull();
    expect(aside!.querySelector('.om-html-detail-share-row')).toBeNull();

    const asideShareBtn = aside!.querySelector<HTMLButtonElement>('.om-html-detail-action-row button[aria-label="Share"]');
    expect(asideShareBtn).not.toBeNull();
    await act(async () => {
      asideShareBtn!.click();
      await flushMicrotasks();
    });
    const asidePopover = document.body.querySelector('.om-html-detail-share-popover');
    expect(asidePopover).not.toBeNull();
    expect(asidePopover!.querySelector<HTMLInputElement>('.om-html-detail-share-url-input')?.value).toBe('https://open-design.app/artifact/item-1?ref=alice');
  });

  it('normalizes public sandbox preview shareUrl to /studio/html-explore/{slug} under merged public base', async () => {
    const { createPublicBase, renderPublicBaseMeta, resetPublicBaseCache } = await import('../../../../shared/public-base');
    document.head.insertAdjacentHTML(
      'beforeend',
      renderPublicBaseMeta(createPublicBase({
        origin: window.location.origin,
        pagePrefix: '/studio',
        apiPrefix: '/studio',
        authPrefix: '/studio',
        assetPrefix: '/studio',
      })),
    );
    resetPublicBaseCache();
    try {
      const work = {
        ...SAMPLE_ITEMS[0]!,
        id: 'item-sandbox',
        title: 'Fluted Glass Toy',
        slug: 'fluted-glass-toy',
        visibility: 'public' as const,
        moderationStatus: 'approved' as const,
        shareUrl: 'https://preview.open-design.ai/share/html/fluted-glass-toy/',
        previewUrl: 'https://preview.open-design.ai/share/html/fluted-glass-toy/',
      };
      vi.mocked(htmlCommunityClient.fetchItem).mockResolvedValue({
        item: work,
        comments: [],
        related: [],
        viewer: { liked: false, bookmarked: false },
      });

      const root = createRoot(container);
      await act(async () => {
        root.render(
          <I18nProvider locale="en">
            <HtmlCommunityLayout.Provider value="workspace">
              <HtmlCommunityDetailModal
                itemId={work.id}
                poolItems={[work]}
                onClose={() => {}}
                onRemix={() => {}}
                onItemUpdated={() => {}}
                onSelectTopic={() => {}}
              />
            </HtmlCommunityLayout.Provider>
          </I18nProvider>,
        );
        await flushMicrotasks();
      });

      const shareBtn = document.body.querySelector<HTMLButtonElement>('[data-action="share"] button');
      expect(shareBtn).not.toBeNull();
      await act(async () => {
        shareBtn!.click();
        await flushMicrotasks();
      });

      const popover = document.body.querySelector('.om-html-detail-share-popover');
      expect(popover).not.toBeNull();
      expect(popover!.querySelector<HTMLInputElement>('.om-html-detail-share-url-input')?.value).toBe(
        `${window.location.origin}/studio/html-explore/fluted-glass-toy?ref=alice`,
      );
      const shareXLink = popover!.querySelector<HTMLAnchorElement>('a.om-html-detail-share-action-btn');
      expect(new URL(shareXLink!.href).searchParams.get('url')).toBe(
        `${window.location.origin}/studio/html-explore/fluted-glass-toy`,
      );

      await act(async () => {
        root.unmount();
      });

      // External curated links whose query string happens to contain /share/html/ must stay untouched.
      const externalCurated = {
        ...SAMPLE_ITEMS[0]!,
        id: 'item-external-query',
        title: 'External Curated Demo',
        slug: 'external-curated-demo',
        sourceKind: 'open-source' as const,
        visibility: 'public' as const,
        moderationStatus: 'approved' as const,
        shareUrl: 'https://example.org/?path=/share/html/demo/',
        previewUrl: 'https://example.org/?path=/share/html/demo/',
      };
      vi.mocked(htmlCommunityClient.fetchItem).mockResolvedValue({
        item: externalCurated,
        comments: [],
        related: [],
        viewer: { liked: false, bookmarked: false },
      });

      const root2 = createRoot(container);
      await act(async () => {
        root2.render(
          <I18nProvider locale="en">
            <HtmlCommunityLayout.Provider value="workspace">
              <HtmlCommunityDetailModal
                itemId={externalCurated.id}
                poolItems={[externalCurated]}
                onClose={() => {}}
                onRemix={() => {}}
                onItemUpdated={() => {}}
                onSelectTopic={() => {}}
              />
            </HtmlCommunityLayout.Provider>
          </I18nProvider>,
        );
        await flushMicrotasks();
      });

      const shareBtn2 = document.body.querySelector<HTMLButtonElement>('[data-action="share"] button');
      expect(shareBtn2).not.toBeNull();
      await act(async () => {
        shareBtn2!.click();
        await flushMicrotasks();
      });

      const popover2 = document.body.querySelector('.om-html-detail-share-popover');
      expect(popover2).not.toBeNull();
      expect(popover2!.querySelector<HTMLInputElement>('.om-html-detail-share-url-input')?.value).toBe(
        'https://example.org/?path=%2Fshare%2Fhtml%2Fdemo%2F&ref=alice',
      );

      await act(async () => {
        root2.unmount();
      });
    } finally {
      document.head.querySelectorAll('meta[name="od-public-base"]').forEach(node => node.remove());
      resetPublicBaseCache();
    }
  });
});
