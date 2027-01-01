// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersonalAgentStateSnapshot } from '../../../../shared/personal-agent';
import { writeStorage } from '../../gameHostBoundary/storage';
import { I18nProvider } from '../../i18n/I18n';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../../utils/cloudRuntime';
import { clearPrivateSwrCache, dispatchPrivateAccountChanged, setPrivateSwrIdentity } from '../swrCache';
import {
  configureTrackingV2,
  flushTrackingV2,
  resetTrackingV2ForTests,
  syncV2ActivePageContext,
} from '../trackingV2';
import {
  publishPersonalAgentAuthRequired,
  publishPersonalAgentPresence,
  resetPersonalAgentPresenceForTests,
} from './personalAgentPresence';
import { dismissOdiNewBadge } from './odiNewBadge';
import { SidebarOdiNav } from './SidebarOdiNav';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeSnapshot(): PersonalAgentStateSnapshot {
  const now = '2026-04-01T10:00:00.000Z';
  return {
    profile: {
      name: 'Odi',
      persona: 'Creative companion',
      activeWorkerChatId: null,
      proactivePushEnabled: true,
      paused: false,
      compactedDigest: null,
      compactedThroughMessageId: null,
      compactedMessageCount: 0,
      compactionCount: 0,
      lastCompactedAt: null,
      updatedAt: now,
    },
    messages: [],
    memories: [],
    memoryDigest: '',
    memoryLimits: {
      userProfileMaxChars: 1200,
      workingMemoryMaxChars: 2400,
      userProfileUsedChars: 0,
      workingMemoryUsedChars: 0,
    },
    sessions: [],
    activities: [],
    schedules: [],
    briefs: [],
    workspaceSummary: {
      activeSessions: 0,
      runningSessions: 0,
      totalArtifacts: 0,
      pendingApprovals: 0,
      activeSchedules: 0,
      unreadProactiveCount: 0,
    },
    contextStatus: {
      totalMessages: 0,
      archivedMessages: 0,
      activeWindowMessages: 0,
      uncompactedMessages: 0,
      compactedThroughMessageId: null,
      compactedMessageCount: 0,
      compactionCount: 0,
      lastCompactedAt: null,
      hasMoreOlderMessages: false,
      estimatedActiveTokens: 0,
      latestCompaction: null,
    },
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  resetPersonalAgentPresenceForTests();
  setCachedCloudDisklessMode(false);
  setCloudAuthHint('unknown');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  clearPrivateSwrCache();
  writeStorage('local', 'odi:first-turn-sent:user-alice:ws-alice', null);
  resetPersonalAgentPresenceForTests();
  resetTrackingV2ForTests();
  setCachedCloudDisklessMode(false);
  setCloudAuthHint('unknown');
  vi.restoreAllMocks();
});

it('plays Odi only on mouse hover and respects reduced motion and paused status', async () => {
  const media = '(prefers-reduced-motion: reduce)';
  const preference = Object.assign(new EventTarget(), {
    media, matches: false, onchange: null, addListener() {}, removeListener() {},
  });
  const matchMedia = window.matchMedia.bind(window);
  vi.spyOn(window, 'matchMedia').mockImplementation(query => query === media ? preference : matchMedia(query));
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <SidebarOdiNav odiActive conversations={[]} openSettings={() => {}} navigateAndClose={fn => fn()} scheduleCloseFlyout={() => {}} />
      </I18nProvider>,
    );
  });

  const button = container.querySelector('.om-app-sidebar-odi')!;
  const icon = button.querySelector('.om-app-sidebar-odi-icon')!;
  const pointer = (type: string, pointerType = 'mouse') => act(() => {
    button.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType }));
  });
  const svg = icon.querySelector('svg')!;
  const [body, eyes] = svg.querySelectorAll(':scope > path');
  expect(body.getAttribute('fill')).toBe('light-dark(var(--color-black), var(--motion-brand-surface))');
  expect(body.getAttribute('stroke')).toBe(body.getAttribute('fill'));
  expect(eyes.getAttribute('fill')).toBe('light-dark(var(--motion-brand-surface), var(--motion-chrome-active))');
  expect(svg.querySelector('defs, mask, use')).toBeNull();
  expect(icon.querySelector('animate')).toBeNull();
  await pointer('pointerover', 'touch');
  expect(icon.querySelector('animate')).toBeNull();
  await pointer('pointerout', 'touch');
  await pointer('pointerover');
  expect(icon.querySelectorAll('animate')).toHaveLength(2);
  expect(icon.querySelector('svg')).toBe(svg);
  expect(svg.querySelector('path')).toBe(body);
  await pointer('pointerout');
  expect(icon.querySelector('animate')).toBeNull();
  expect(icon.querySelector('svg')).toBe(svg);
  await pointer('pointerover');
  expect(icon.querySelectorAll('animate')).toHaveLength(2);

  const reduceMotion = (matches: boolean) => act(() => {
    preference.matches = matches;
    preference.dispatchEvent(new Event('change'));
  });
  await reduceMotion(true);
  expect(icon.querySelector('animate')).toBeNull();
  expect(icon.querySelector('path')?.getAttribute('d')).toBeTruthy();
  await reduceMotion(false);
  expect(icon.querySelectorAll('animate')).toHaveLength(2);

  const snapshot = makeSnapshot();
  snapshot.profile.paused = true;
  act(() => publishPersonalAgentPresence(snapshot));
  expect(icon.querySelector('animate')).toBeNull();
  expect(container.querySelector('.om-app-sidebar-odi-pause')).not.toBeNull();
});

it('replays the NEW sweep on each page entry or sidebar expansion, without restarting on ordinary renders', async () => {
  setPrivateSwrIdentity({ userId: 'badge-demo', workspaceId: 'ws' });
  const render = (visible: boolean, pathname: string) => act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SidebarOdiNav
          pathname={pathname} visible={visible} odiActive={pathname === '/odi'} conversations={[]}
          openSettings={() => {}} navigateAndClose={fn => fn()} scheduleCloseFlyout={() => {}}
        />
      </I18nProvider>,
    );
  });
  const badge = () => container.querySelector('[data-nav-badge="NEW"]')!;
  await render(false, '/odi');
  expect(badge().getAttribute('data-entrance')).toBeNull();
  await render(true, '/odi');
  const first = badge();
  expect(first.getAttribute('data-entrance')).toBe('sweep');
  await render(true, '/odi');
  expect(badge()).toBe(first);
  await render(true, '/assets');
  const second = badge();
  expect(second).not.toBe(first);
  expect(second.getAttribute('data-entrance')).toBe('sweep');
  await render(true, '/odi');
  expect(badge()).not.toBe(second);
  expect(badge().getAttribute('data-entrance')).toBe('sweep');
  await render(false, '/odi');
  expect(badge().getAttribute('data-entrance')).toBeNull();
  await render(true, '/odi');
  expect(badge().getAttribute('data-entrance')).toBe('sweep');
});

it('prioritizes live activity over NEW and restores the badge when idle', async () => {
  const renderNav = async (conversations: { state: string }[]) => {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SidebarOdiNav odiActive={false} conversations={conversations} openSettings={() => {}} navigateAndClose={fn => fn()} scheduleCloseFlyout={() => {}} />
        </I18nProvider>,
      );
    });
  };
  await renderNav([]);
  const button = container.querySelector('.om-app-sidebar-odi')!;
  expect(button.querySelector('[data-nav-badge]')?.textContent).toBe('NEW');
  for (const state of ['running', 'waiting']) {
    await renderNav([{ state }]);
    expect(button.getAttribute('data-odi-status')).toBe(state);
    expect(button.querySelector('[data-nav-badge]')).toBeNull();
    expect(button.querySelector('.om-app-sidebar-odi-dot')).not.toBeNull();
  }
  await renderNav([]);
  const snapshot = makeSnapshot();
  snapshot.workspaceSummary.unreadProactiveCount = 2;
  act(() => publishPersonalAgentPresence(snapshot));
  expect(button.querySelector('.om-app-sidebar-odi-count')?.textContent).toBe('2');
  expect(button.querySelector('[data-nav-badge]')).toBeNull();
  act(() => publishPersonalAgentPresence(makeSnapshot()));
  expect(button.querySelector('[data-nav-badge]')?.textContent).toBe('NEW');
});

describe('SidebarOdiNav signed-out indicator (OPEND-8930)', () => {
  it('hides the ready indicator for guests and restores it after sign-in', async () => {
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('guest');

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <SidebarOdiNav
            odiActive={true}
            conversations={[]}
            openSettings={() => {}}
            navigateAndClose={(fn) => fn()}
            scheduleCloseFlyout={() => {}}
          />
        </I18nProvider>,
      );
    });

    const btn = container.querySelector<HTMLButtonElement>('.om-app-sidebar-odi');
    expect(btn).not.toBeNull();
    expect(btn!.getAttribute('data-odi-status')).toBe('signed_out');
    expect(btn!.querySelector('[data-nav-badge]')).toBeNull();
    expect(container.querySelector('.om-app-sidebar-odi-dot')).toBeNull();

    // Even outside cloud-diskless guest hint, explicit authRequired from PersonalAgentPanel suppresses the green dot.
    await act(async () => {
      setCachedCloudDisklessMode(false);
      setCloudAuthHint('unknown');
      publishPersonalAgentAuthRequired(true);
    });
    expect(btn!.getAttribute('data-odi-status')).toBe('signed_out');
    expect(btn!.querySelector('[data-nav-badge]')).toBeNull();
    expect(container.querySelector('.om-app-sidebar-odi-dot')).toBeNull();

    // The new badge replaces only the idle ready dot until a turn succeeds.
    await act(async () => {
      setCloudAuthHint('authenticated');
      setPrivateSwrIdentity({ userId: 'user-alice', workspaceId: 'ws-alice' });
      const customSnap = makeSnapshot();
      customSnap.profile.name = 'Alice Odi';
      publishPersonalAgentPresence(customSnap, []);
    });
    expect(btn!.getAttribute('data-odi-status')).toBe('ready');
    expect(btn!.querySelector('[data-nav-badge]')?.textContent).toBe('NEW');
    expect(container.querySelector('.om-app-sidebar-odi-dot')).toBeNull();
    act(() => dismissOdiNewBadge());
    expect(btn!.querySelector('[data-nav-badge]')).toBeNull();
    expect(container.querySelector('.om-app-sidebar-odi-dot')).not.toBeNull();
    expect(btn!.textContent).toContain('Alice Odi');

    // Same-account balance/plan refresh (bare account-changed without sign-out or identity switch) preserves presence.
    await act(async () => {
      dispatchPrivateAccountChanged(false);
    });
    expect(btn!.getAttribute('data-odi-status')).toBe('ready');
    expect(btn!.textContent).toContain('Alice Odi');

    // Explicit sign-out while PersonalAgentPanel is unmounted clears prior user's name and hides the green dot.
    await act(async () => {
      setCachedCloudDisklessMode(true);
      setCloudAuthHint('guest');
      dispatchPrivateAccountChanged(true);
    });
    expect(btn!.getAttribute('data-odi-status')).toBe('signed_out');
    expect(btn!.querySelector('[data-nav-badge]')).toBeNull();
    expect(container.querySelector('.om-app-sidebar-odi-dot')).toBeNull();
    expect(btn!.textContent).not.toContain('Alice Odi');

    // In-place sign-in while PersonalAgentPanel is unmounted clears stale authRequired so sidebar recovers.
    await act(async () => {
      setCloudAuthHint('authenticated');
      dispatchPrivateAccountChanged(false);
    });
    expect(btn!.getAttribute('data-odi-status')).toBe('ready');
    expect(btn!.querySelector('[data-nav-badge]')).toBeNull();
    expect(container.querySelector('.om-app-sidebar-odi-dot')).not.toBeNull();
  });

  it('reconciles authRequired when sign-in completes while SidebarOdiNav is unmounted', async () => {
    act(() => root.unmount());
    setCachedCloudDisklessMode(false);
    setCloudAuthHint('unknown');
    publishPersonalAgentAuthRequired(true);

    // User signs in before the mobile sidebar drawer mounts.
    setCloudAuthHint('authenticated');
    setPrivateSwrIdentity({ userId: 'user-bob', workspaceId: 'ws-bob' });

    root = createRoot(container);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <SidebarOdiNav
            odiActive={false}
            conversations={[]}
            openSettings={() => {}}
            navigateAndClose={(fn) => fn()}
            scheduleCloseFlyout={() => {}}
          />
        </I18nProvider>,
      );
    });
    const btn = container.querySelector<HTMLButtonElement>('.om-app-sidebar-odi');
    expect(btn?.getAttribute('data-odi-status')).toBe('ready');
    expect(btn?.querySelector('.om-app-sidebar-odi-icon svg > path')?.getAttribute('fill')).toBe('none');
    expect(btn?.querySelector('.om-app-sidebar-odi-icon svg > path:last-child')?.getAttribute('fill')).toBe('light-dark(var(--motion-asset-logo-ink), currentColor)');
    expect(btn?.querySelector('mask')).toBeNull();
    expect(btn?.querySelector('[data-nav-badge]')?.textContent).toBe('NEW');
  });

  it('tracks nav_odi and nav_channels sidebar clicks in Tracking v2', async () => {
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { events?: Array<Record<string, unknown>> };
        sent.push(...(parsed.events ?? []));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );
    configureTrackingV2({
      protocol: 'v2',
      enabled: true,
      env: 'test',
      appVersion: '1.0.0',
      appCommit: 'abcdef1',
    });
    syncV2ActivePageContext({ page: 'explore', scene: 'gallery', studio: 'none', workType: 'none' });

    const onOpenOdi = vi.fn();
    const openSettings = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SidebarOdiNav
            odiActive={false}
            conversations={[]}
            onOpenOdi={onOpenOdi}
            openSettings={openSettings}
            navigateAndClose={(fn) => fn()}
            scheduleCloseFlyout={() => {}}
          />
        </I18nProvider>,
      );
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.om-app-sidebar-odi')!.click();
    });
    expect(onOpenOdi).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SidebarOdiNav
            odiActive={false}
            conversations={[]}
            openSettings={openSettings}
            navigateAndClose={(fn) => fn()}
            scheduleCloseFlyout={() => {}}
          />
        </I18nProvider>,
      );
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.om-app-sidebar-odi')!.click();
    });
    expect(openSettings).toHaveBeenCalledWith('channels');

    await flushTrackingV2();
    const clicks = sent.filter((e) => e.event_name === 'element_clicked');
    expect(clicks).toHaveLength(2);
    expect(clicks[0]).toMatchObject({
      event_name: 'element_clicked',
      studio: 'none',
      work_type: 'none',
      properties: {
        page: 'explore',
        scene: 'gallery',
        area: 'sidebar',
        element: 'nav_odi',
        nav_target: 'chat',
        option_value: 'odi',
      },
    });
    expect(clicks[1]).toMatchObject({
      event_name: 'element_clicked',
      studio: 'none',
      work_type: 'none',
      properties: {
        page: 'explore',
        scene: 'gallery',
        area: 'sidebar',
        element: 'nav_channels',
        nav_target: 'settings',
        option_value: 'channels',
      },
    });
  });
});
