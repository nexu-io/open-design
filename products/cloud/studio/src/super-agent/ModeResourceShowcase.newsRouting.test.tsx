// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import {
  clearCommunityTabRequest,
  communityFeed,
  hasUnseenCommunityItems,
  requestCommunityFeed,
  requestCommunityPost,
} from '../motion/game/gameCommunityFeedData';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { findSuperAgentMode, ModeResourceShowcase } from './ModeResourceShowcase';

const gameMode = findSuperAgentMode('game')!;

describe('ModeResourceShowcase Community tab and Explore news routing', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearCommunityTabRequest();
    setCloudFeatureOverridesForTest({ gameStudio: true });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline in test')));
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    localStorage.clear();
    sessionStorage.clear();
    clearCommunityTabRequest();
    setCloudFeatureOverridesForTest(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const renderShowcase = (browseGameTemplates: boolean) => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ModeResourceShowcase
            active
            browseGameTemplates={browseGameTemplates}
            mode={gameMode}
            attachments={[]}
            composer={<div />}
            onToggleAttachment={vi.fn()}
            onApplyTemplate={vi.fn()}
            onPickPrompt={vi.fn()}
            onOpenAllResources={vi.fn()}
            onClose={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const getTab = (label: string) =>
      [...container!.querySelectorAll<HTMLButtonElement>('.om-sa-game-showcase-tab')].find(
        button => button.textContent?.trim() === label,
      );
    return { getTab };
  };

  it('opens the Community tab when entering from an Explore news post', () => {
    const firstPost = communityFeed()[0]!;
    requestCommunityPost(firstPost.id);

    const { getTab } = renderShowcase(true);
    expect(getTab('Community')?.getAttribute('aria-selected')).toBe('true');
    expect(getTab('Templates')?.getAttribute('aria-selected')).toBe('false');
  });

  it('opens the Community tab when selecting View all in Explore News', () => {
    requestCommunityFeed();

    const { getTab } = renderShowcase(true);
    expect(getTab('Community')?.getAttribute('aria-selected')).toBe('true');
    expect(getTab('Templates')?.getAttribute('aria-selected')).toBe('false');
  });

  it('keeps the Templates top-level tab selected for normal template browsing', () => {
    const { getTab } = renderShowcase(true);
    expect(getTab('Templates')?.getAttribute('aria-selected')).toBe('true');
    expect(getTab('Community')?.getAttribute('aria-selected')).toBe('false');
  });

  it.each([true, false])('shows the Community filter only as a fallback when game discovery is %s', discoveryAvailable => {
    setCloudFeatureOverridesForTest({ gameStudio: discoveryAvailable });
    const { getTab } = renderShowcase(true);
    const filters = container!.querySelector('[role="tablist"][aria-label="Template filters"]');
    expect(filters).not.toBeNull();
    const filterLabels = [...filters!.querySelectorAll('[role="tab"]')].map(tab => tab.textContent?.trim());
    expect(filterLabels.includes('Community')).toBe(!discoveryAvailable);
    expect(Boolean(getTab('Community'))).toBe(discoveryAvailable);
  });

  it('shows the group icon and clears the unread dot after visiting Community', () => {
    expect(hasUnseenCommunityItems()).toBe(true);
    const { getTab } = renderShowcase(true);
    const communityTab = getTab('Community')!;
    const dot = '.om-game-community-tab-dot';
    expect(communityTab.getAttribute('aria-selected')).toBe('false');
    expect(communityTab.querySelector('svg[data-odui-icon="group-line"]')).not.toBeNull();
    expect(communityTab.querySelector(dot)?.getAttribute('aria-hidden')).toBe('true');

    act(() => communityTab.click());
    expect(communityTab.getAttribute('aria-selected')).toBe('true');
    expect(communityTab.querySelector(dot)).toBeNull();
    expect(hasUnseenCommunityItems()).toBe(false);

    act(() => getTab('Templates')!.click());
    expect(communityTab.querySelector(dot)).toBeNull();
  });

  it('shows the unread dot for a returning user when seenIds does not cover newer bundled items', () => {
    localStorage.setItem('openmotion.game.community.seenIds', JSON.stringify(['legacy-already-seen-post']));
    expect(hasUnseenCommunityItems()).toBe(true);
    const { getTab } = renderShowcase(true);
    const communityTab = getTab('Community')!;
    expect(communityTab.querySelector('.om-game-community-tab-dot')?.getAttribute('aria-hidden')).toBe('true');
  });
});
