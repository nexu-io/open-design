// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, translate, type Locale } from '../i18n/I18n';
import { BLACK_FRIDAY_ENDS_AT, BLACK_FRIDAY_STARTS_AT } from '../motion/campaignAttribution';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { BUILD_TAKING_LONG_MS, formatBuildElapsed, GameBuildWaitBanner, GameBuildWaitStage } from './GameBuildWait';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(node: React.ReactNode, locale: Locale = 'en') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<I18nProvider initialLocale={locale}>{node}</I18nProvider>));
  return { container, unmount: () => act(() => root.unmount()) };
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-out' })));
});

afterEach(() => {
  setCachedCloudDisklessMode(false);
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('formatBuildElapsed', () => {
  it('shows minutes and seconds, and hours once past an hour', () => {
    expect(formatBuildElapsed(0)).toBe('00:00');
    expect(formatBuildElapsed(3 * 60_000 + 42_000)).toBe('03:42');
    expect(formatBuildElapsed(3_600_000 + 5_000)).toBe('1:00:05');
    expect(formatBuildElapsed(-500)).toBe('00:00');
  });
});

describe('GameBuildWaitStage', () => {
  it('offers community games while building, renders the progress bar, and promotes the Year-End speed-up CTA during campaign', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BLACK_FRIDAY_STARTS_AT + 60_000);
    try {
      const onPlay = vi.fn();
      const { container, unmount } = mount(
        <GameBuildWaitStage startedAt={Date.now() - 65_000} onPlayWhileWaiting={onPlay} />,
      );
      expect(container.textContent).toContain('Building your game');
      expect(container.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBeTruthy();
      expect(container.querySelector('.om-sa-build-wait-elapsed')?.textContent).toMatch(/Waited 01:0\d/);
      const yearEnd = container.querySelector<HTMLAnchorElement>('.om-sa-build-wait-yearend');
      expect(yearEnd).not.toBeNull();
      expect(yearEnd!.textContent).toContain('Upgrade to speed up builds');
      expect(yearEnd!.textContent).toContain('Annual up to 60% off');
      expect(new URL(yearEnd!.href).searchParams.get('od_campaign_id')).toBe('year_end_2026');
      const play = container.querySelector<HTMLButtonElement>('.om-sa-build-wait-play');
      expect(play).not.toBeNull();
      expect(play!.getAttribute('data-secondary')).toBe('true');
      expect(play!.getAttribute('data-primary')).toBeNull();
      act(() => play!.click());
      expect(onPlay).toHaveBeenCalledTimes(1);
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens the Year-End speedup strip in a new tab under Cloud Web so builds are never interrupted', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BLACK_FRIDAY_STARTS_AT + 60_000);
    setCachedCloudDisklessMode(true);
    try {
      const { container, unmount } = mount(
        <GameBuildWaitStage startedAt={Date.now() - 30_000} onPlayWhileWaiting={() => {}} />,
      );
      const yearEnd = container.querySelector<HTMLAnchorElement>('.om-sa-build-wait-yearend');
      expect(yearEnd).not.toBeNull();
      expect(yearEnd?.getAttribute('target')).toBe('_blank');
      expect(yearEnd?.getAttribute('rel')).toBe('noopener noreferrer');
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('hides the Year-End speedup strip for Ultra accounts and keeps Play games while you wait primary', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BLACK_FRIDAY_STARTS_AT + 60_000);
    const fetchMock = vi.fn(async () => Response.json({ state: 'signed-in', plan: 'ultra', user: { email: 'ultra@example.com' } }));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const { container, unmount } = mount(
        <GameBuildWaitStage startedAt={Date.now() - 30_000} onPlayWhileWaiting={() => {}} />,
      );
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(container.querySelector('.om-sa-build-wait-yearend')).toBeNull();
      const play = container.querySelector<HTMLButtonElement>('.om-sa-build-wait-play');
      expect(play?.getAttribute('data-primary')).toBe('true');
      expect(play?.getAttribute('data-secondary')).toBeNull();
      unmount();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('restores Play games while you wait as primary CTA outside the campaign window', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BLACK_FRIDAY_ENDS_AT + 60_000);
    try {
      const { container, unmount } = mount(
        <GameBuildWaitStage startedAt={Date.now() - 30_000} onPlayWhileWaiting={() => {}} />,
      );
      expect(container.querySelector('.om-sa-build-wait-yearend')).toBeNull();
      const play = container.querySelector<HTMLButtonElement>('.om-sa-build-wait-play');
      expect(play?.getAttribute('data-primary')).toBe('true');
      expect(play?.getAttribute('data-secondary')).toBeNull();
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops the estimate once the build runs longer than usual', () => {
    const { container, unmount } = mount(
      <GameBuildWaitStage startedAt={Date.now() - BUILD_TAKING_LONG_MS - 1000} onPlayWhileWaiting={() => {}} />,
    );
    expect(container.querySelector('[data-taking-long="true"]')).not.toBeNull();
    expect(container.textContent).toContain('Taking longer than usual');
    unmount();
  });

  it('renders Play games while you wait cleanly without the legacy pointing hand overlay', () => {
    const stage = mount(<GameBuildWaitStage startedAt={Date.now()} onPlayWhileWaiting={() => {}} />);
    expect(stage.container.querySelector('.om-sa-build-wait-hand')).toBeNull();
    expect(stage.container.querySelector('.om-sa-build-wait-play[data-hinted]')).toBeNull();
    stage.unmount();
  });

  it('keeps the plain placeholder when there is no feed to offer', () => {
    const { container, unmount } = mount(<GameBuildWaitStage startedAt={null} />);
    expect(container.querySelector('.om-sa-build-wait-play')).toBeNull();
    expect(container.textContent).toContain('The game will load here when it is ready.');
    unmount();
  });
});

describe('GameBuildWaitBanner', () => {
  // The strip is portalled to document.body, so it is looked up there.
  it('lets the player return while building and play once ready', () => {
    const onBack = vi.fn();
    const onDismiss = vi.fn();
    const building = mount(
      <GameBuildWaitBanner phase="building" title="Fruit Catch" startedAt={Date.now() - 30_000} onBack={onBack} onDismiss={onDismiss} />,
    );
    expect(document.body.textContent).toContain('Fruit Catch is building');
    // Screen readers hear the phase, not the ticking timer.
    expect(document.body.querySelector('[role="status"]')?.textContent).toBe('Fruit Catch is building');
    expect(document.body.textContent).toContain('Back to my game');
    expect(document.body.querySelector('.om-sa-build-wait-banner-close')).toBeNull();
    building.unmount();

    const ready = mount(
      <GameBuildWaitBanner phase="ready" title="Fruit Catch" startedAt={null} onBack={onBack} onDismiss={onDismiss} />,
    );
    expect(document.body.textContent).toContain('Fruit Catch is ready');
    expect(document.body.querySelector('.om-sa-build-wait-banner-action')?.textContent).toBe('Play now');
    act(() => document.body.querySelector<HTMLButtonElement>('.om-sa-build-wait-banner-action')!.click());
    expect(onBack).toHaveBeenCalledTimes(1);
    act(() => document.body.querySelector<HTMLButtonElement>('.om-sa-build-wait-banner-close')!.click());
    expect(onDismiss).toHaveBeenCalledTimes(1);
    ready.unmount();
  });

  it('truncates only a long game name and keeps the timer and actions', () => {
    const longTitle = 'Make a game where a basket catches falling fruit, the speed keeps rising and bombs end the run';
    const building = mount(
      <GameBuildWaitBanner phase="building" title={longTitle} startedAt={Date.now() - 65_000} onBack={() => {}} onDismiss={() => {}} />,
      'zh-CN',
    );
    const label = document.body.querySelector('.om-sa-build-wait-banner-label');
    const name = label?.querySelector<HTMLElement>('.om-sa-build-wait-banner-title');
    expect(name?.textContent).toBe(longTitle);
    expect(name?.getAttribute('title')).toBe(longTitle);
    expect(label?.textContent?.startsWith(`「${longTitle}」生成中 · `)).toBe(true);
    // The timer sits outside the truncated name, so it is never cut off.
    expect(label?.textContent?.slice(-5)).toMatch(/^01:0\d$/);
    expect(name?.textContent).not.toContain('01:0');
    expect(document.body.querySelector('.om-sa-build-wait-banner-action')?.textContent).toBe('回去看看');
    expect(document.body.querySelector('[role="status"]')?.textContent).toBe(`「${longTitle}」生成中`);
    building.unmount();

    const ready = mount(
      <GameBuildWaitBanner phase="ready" title={longTitle} startedAt={null} onBack={() => {}} onDismiss={() => {}} />,
    );
    expect(document.body.querySelector('.om-sa-build-wait-banner-title')?.textContent).toBe(longTitle);
    expect(document.body.querySelector('.om-sa-build-wait-banner-label')?.textContent).toBe(`${longTitle} is ready`);
    expect(document.body.querySelector('.om-sa-build-wait-banner-action')).not.toBeNull();
    expect(document.body.querySelector('.om-sa-build-wait-banner-close')).not.toBeNull();
    ready.unmount();
  });

  it.each([
    ['zh-CN', '去玩', '试玩'],
    ['ja', '遊ぶ', 'プレイ'],
    ['de', 'Jetzt spielen', 'Spielen'],
  ] as const)('keeps the finished-game action distinct from the leaderboard in %s', (locale, finished, leaderboard) => {
    const ready = mount(
      <GameBuildWaitBanner phase="ready" title="Fruit Catch" startedAt={null} onBack={() => {}} />,
      locale,
    );
    expect(document.body.querySelector('.om-sa-build-wait-banner-action')?.textContent).toBe(finished);
    expect(translate(locale, 'Play now')).toBe(leaderboard);
    ready.unmount();
  });
});
