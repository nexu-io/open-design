// @vitest-environment happy-dom
import { act } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { I18nProvider } from '../i18n/I18n';

const reportGameClick = vi.fn();
vi.mock('../motion/game/gameTracking', () => ({ reportGameClick: (...args: unknown[]) => reportGameClick(...args) }));

const {
  GameShareGuide,
  SHARE_GUIDE_DURATION_MS,
  SHARE_GUIDE_RECENT_MS,
  SHARE_GUIDE_ROTATE_MS,
  hasSeenShareGuide,
  markShareGuideSeen,
  resetShareGuideMemoryForTests,
  shouldOfferShareGuide,
} = await import('./GameShareGuide');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(node: React.ReactNode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<I18nProvider initialLocale="en">{node}</I18nProvider>));
  return {
    container,
    rerender: (next: React.ReactNode) => act(() => root.render(<I18nProvider initialLocale="en">{next}</I18nProvider>)),
    unmount: () => act(() => root.unmount()),
  };
}

it('retires an in-memory share guide marker on account change', () => {
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'first' });
  const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  try {
    markShareGuideSeen('old-game');
    expect(hasSeenShareGuide('old-game')).toBe(true);
  } finally { blocked.mockRestore(); }
  setPrivateSwrIdentity({ userId: 'second', workspaceId: 'second' });
  expect(hasSeenShareGuide('old-game')).toBe(false);
  setPrivateSwrIdentity(null);
});

const NOW = Date.parse('2026-12-01T12:00:00Z');
const base = {
  gameId: 'fruit-catch',
  source: 'mine' as const,
  status: 'ready' as const,
  createdAt: new Date(NOW - 5 * 60_000).toISOString(),
  updatedAt: new Date(NOW - 60_000).toISOString(),
  chatRunning: false,
  alreadyShared: false,
  shareAvailable: true,
  now: NOW,
};

beforeEach(() => {
  // happy-dom lays nothing out; give the Share button a size so the tip can anchor to it.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    { left: 100, top: 10, right: 180, bottom: 42, width: 80, height: 32, x: 100, y: 10, toJSON: () => ({}) } as DOMRect,
  );
  window.localStorage.clear();
  resetShareGuideMemoryForTests();
  reportGameClick.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('shouldOfferShareGuide', () => {
  it('offers the tip for the player’s own game that just finished building', () => {
    expect(shouldOfferShareGuide(base)).toBe(true);
  });

  it('waits until the game was made: an untouched 1-click remix copy shows nothing', () => {
    expect(shouldOfferShareGuide({ ...base, updatedAt: base.createdAt })).toBe(false);
    expect(shouldOfferShareGuide({ ...base, updatedAt: undefined })).toBe(false);
  });

  it('skips other people’s games, unfinished builds, shared games and old games', () => {
    expect(shouldOfferShareGuide({ ...base, source: 'community' })).toBe(false);
    expect(shouldOfferShareGuide({ ...base, source: 'template' })).toBe(false);
    expect(shouldOfferShareGuide({ ...base, status: 'building' })).toBe(false);
    expect(shouldOfferShareGuide({ ...base, status: 'failed' })).toBe(false);
    expect(shouldOfferShareGuide({ ...base, chatRunning: true })).toBe(false);
    expect(shouldOfferShareGuide({ ...base, alreadyShared: true })).toBe(false);
    expect(shouldOfferShareGuide({ ...base, shareAvailable: false })).toBe(false);
    expect(shouldOfferShareGuide({ ...base, createdAt: undefined })).toBe(false);
    expect(shouldOfferShareGuide({ ...base, createdAt: new Date(NOW - SHARE_GUIDE_RECENT_MS - 1).toISOString() })).toBe(false);
  });
});

describe('GameShareGuide', () => {
  const shareButton = <button type="button" className="om-button">Share</button>;

  it('points at Share once per game and marks the game as seen', () => {
    const { container, rerender, unmount } = mount(<GameShareGuide gameId="fruit-catch" eligible>{shareButton}</GameShareGuide>);
    expect(document.querySelector('.om-sa-share-guide-hand')).not.toBeNull();
    expect(document.body.textContent).toContain('Send it to friends to play');
    expect(hasSeenShareGuide('fruit-catch')).toBe(true);
    expect(shouldOfferShareGuide(base)).toBe(false);

    act(() => container.querySelector<HTMLButtonElement>('.om-sa-share-guide-target button')!.click());
    expect(reportGameClick).toHaveBeenCalledWith('game_share_guide', 'share_from_guide');
    expect(document.querySelector('.om-sa-share-guide-hand')).toBeNull();

    // A later click on Share is an ordinary share, not one from the tip.
    act(() => container.querySelector<HTMLButtonElement>('.om-sa-share-guide-target button')!.click());
    expect(reportGameClick).toHaveBeenCalledTimes(1);
    rerender(<GameShareGuide gameId="fruit-catch" eligible>{shareButton}</GameShareGuide>);
    expect(document.querySelector('.om-sa-share-guide-hand')).toBeNull();
    unmount();
  });

  it('stays up when the game stops qualifying because it was just marked as seen', () => {
    const { container, rerender, unmount } = mount(<GameShareGuide gameId="fruit-catch" eligible>{shareButton}</GameShareGuide>);
    rerender(<GameShareGuide gameId="fruit-catch" eligible={false}>{shareButton}</GameShareGuide>);
    expect(document.querySelector('.om-sa-share-guide-bubble')).not.toBeNull();
    // Another game on screen hides it.
    rerender(<GameShareGuide gameId="other-game" eligible={false}>{shareButton}</GameShareGuide>);
    expect(document.querySelector('.om-sa-share-guide-bubble')).toBeNull();
    unmount();
  });

  it('ignores clicks that only bubble up through React portals', () => {
    const portalTarget = document.createElement('div');
    document.body.appendChild(portalTarget);
    function PanelThroughPortal() {
      return <>{shareButton}{createPortal(<button type="button" className="panel-close">Close</button>, portalTarget)}</>;
    }
    const { unmount } = mount(<GameShareGuide gameId="fruit-catch" eligible><PanelThroughPortal /></GameShareGuide>);
    act(() => portalTarget.querySelector<HTMLButtonElement>('.panel-close')!.click());
    expect(reportGameClick).not.toHaveBeenCalled();
    expect(document.querySelector('.om-sa-share-guide-bubble')).not.toBeNull();
    unmount();
  });

  it('closes from the bubble and reports the dismissal', () => {
    const { unmount } = mount(<GameShareGuide gameId="fruit-catch" eligible>{shareButton}</GameShareGuide>);
    act(() => document.querySelector<HTMLButtonElement>('button[aria-label="Dismiss share tip"]')!.click());
    expect(reportGameClick).toHaveBeenCalledWith('game_share_guide', 'dismiss_share_guide');
    expect(document.querySelector('.om-sa-share-guide-bubble')).toBeNull();
    unmount();
  });

  it('alternates between the two reasons to share', () => {
    vi.useFakeTimers();
    const { unmount } = mount(<GameShareGuide gameId="fruit-catch" eligible>{shareButton}</GameShareGuide>);
    const current = () => document.querySelector('.om-sa-share-guide-line[data-current] > span:first-child')?.textContent;
    expect(current()).toBe('Send it to friends to play');
    act(() => { vi.advanceTimersByTime(SHARE_GUIDE_ROTATE_MS); });
    expect(current()).toBe('Deploy it and play anytime');
    expect(document.querySelectorAll('.om-sa-share-guide-line')).toHaveLength(2);
    unmount();
  });

  it('leaves by itself after the display time', () => {
    vi.useFakeTimers();
    const { container, unmount } = mount(<GameShareGuide gameId="fruit-catch" eligible>{shareButton}</GameShareGuide>);
    act(() => { vi.advanceTimersByTime(SHARE_GUIDE_DURATION_MS - 1); });
    expect(document.querySelector('.om-sa-share-guide-bubble')).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(document.querySelector('.om-sa-share-guide-bubble')).toBeNull();
    expect(reportGameClick).not.toHaveBeenCalled();
    unmount();
  });

  it('waits until Share is laid out before showing or spending the tip', () => {
    const rect = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    rect.mockReturnValue({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    const { unmount } = mount(<GameShareGuide gameId="fruit-catch" eligible>{shareButton}</GameShareGuide>);
    expect(document.querySelector('.om-sa-share-guide-bubble')).toBeNull();
    expect(hasSeenShareGuide('fruit-catch')).toBe(false);
    unmount();
  });

  it('waits while the page is hidden, then shows once it is visible again', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const { unmount } = mount(<GameShareGuide gameId="fruit-catch" eligible>{shareButton}</GameShareGuide>);
    expect(document.querySelector('.om-sa-share-guide-bubble')).toBeNull();
    expect(hasSeenShareGuide('fruit-catch')).toBe(false);
    visibility.mockReturnValue('visible');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(document.querySelector('.om-sa-share-guide-bubble')).not.toBeNull();
    expect(hasSeenShareGuide('fruit-catch')).toBe(true);
    unmount();
  });

  it('shows nothing without a qualifying game', () => {
    const { container, unmount } = mount(<GameShareGuide gameId="fruit-catch" eligible={false}>{shareButton}</GameShareGuide>);
    expect(document.querySelector('.om-sa-share-guide-hand')).toBeNull();
    expect(container.textContent).toBe('Share');
    unmount();
  });
});
