// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { MAGI2_MODAL_DISMISSED_STORAGE_NAME, MAGI2_MODAL_SEEN_COOKIE } from './magi2LaunchModalConfig';

vi.mock('./AccountSettings', () => ({
  useAccountSummary: () => ({ account: { state: 'signed-out' }, error: false, refresh: vi.fn(), setAccount: vi.fn() }),
}));
vi.mock('./tracking', () => ({ trackMotion: vi.fn() }));
vi.mock('./entitlementAttribution', async importOriginal => {
  const actual = await importOriginal<typeof import('./entitlementAttribution')>();
  return { ...actual, useCheckoutReturnRefresh: () => vi.fn() };
});

import { Magi2LaunchModal } from './Magi2LaunchModal';
import { isMagi2ModalRouteSuppressed } from './magi2LaunchModalSuppression';
import { trackMotion } from './tracking';
import { readWorkspacePage } from './workspacePageRouting';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

const modal = () => document.querySelector('[data-testid="magi2-launch-modal"]');
const seenCookie = () => document.cookie.includes(`${MAGI2_MODAL_SEEN_COOKIE}=`);

function clearCookies() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
}

/** Mirrors WorkspaceFrame: the modal stays mounted across navigation and only its `suppressed` prop changes. */
function renderAt(pathname: string, search = '') {
  const page = readWorkspacePage(search, '', pathname);
  act(() => {
    root.render(
      <I18nProvider initialLocale="zh-CN">
        <Magi2LaunchModal trackingPage="creative_studio" suppressed={isMagi2ModalRouteSuppressed(page)} />
      </I18nProvider>,
    );
  });
  act(() => vi.advanceTimersToNextFrame());
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-15T12:00:00+08:00'));
  vi.mocked(trackMotion).mockClear();
  clearCookies();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  clearCookies();
  window.sessionStorage.clear();
  delete document.documentElement.dataset.magi2ModalOpen;
  vi.useRealTimers();
});

describe('isMagi2ModalRouteSuppressed', () => {
  const suppressedAt = (pathname: string, search = '') => {
    const page = readWorkspacePage(search, '', pathname);
    return isMagi2ModalRouteSuppressed(page);
  };

  it('suppresses every Settings surface', () => {
    expect(suppressedAt('/settings/providers')).toBe(true);
    expect(suppressedAt('/settings')).toBe(true);
    expect(suppressedAt('/', '?page=settings&section=providers')).toBe(true);
    expect(suppressedAt('/', '?page=mcp')).toBe(true);
    expect(suppressedAt('/', '?page=brand-kit')).toBe(true);
  });

  it('suppresses the project editor and open work (agent chat, game project, design project)', () => {
    expect(suppressedAt('/editor/project-1')).toBe(true);
    // A template library or template detail opened from the editor is an overlay on the same route.
    expect(suppressedAt('/editor/project-1', '?templates=1')).toBe(true);
    expect(suppressedAt('/editor/project-1', '?template=some-template')).toBe(true);
    expect(suppressedAt('/', '?page=agent&chat=chat-1')).toBe(true);
    expect(suppressedAt('/', '?page=game&game=game-1')).toBe(true);
    expect(suppressedAt('/', '?page=design&designProject=project-1')).toBe(true);
  });

  it('allows Create home only, excluding Explore, studio modes and overlays', () => {
    expect(suppressedAt('/')).toBe(false);
    expect(suppressedAt('/agent')).toBe(false);
    expect(suppressedAt('/', '?page=agent')).toBe(false);
    expect(suppressedAt('/explore')).toBe(true);
    expect(suppressedAt('/', '?page=explore')).toBe(true);
    expect(suppressedAt('/', '?page=game')).toBe(true);
    expect(suppressedAt('/agent', '?mode=motion')).toBe(true);
    expect(suppressedAt('/agent', '?mode=design')).toBe(true);
    expect(suppressedAt('/agent', '?templates=1')).toBe(true);
    expect(suppressedAt('/agent', '?template=some-template')).toBe(true);
  });
});

describe('Magi2LaunchModal route suppression lifecycle', () => {
  it('stays closed on /settings/providers without writing cookies, then opens on home and suppresses after close', () => {
    renderAt('/settings/providers');
    expect(modal()).toBeNull();
    expect(seenCookie()).toBe(false);
    expect(window.sessionStorage.getItem(MAGI2_MODAL_DISMISSED_STORAGE_NAME)).toBeNull();
    expect(vi.mocked(trackMotion)).not.toHaveBeenCalledWith('surface_view', expect.anything());

    renderAt('/explore');
    expect(modal()).toBeNull();
    expect(seenCookie()).toBe(false);

    renderAt('/agent');
    expect(modal()).not.toBeNull();
    expect(vi.mocked(trackMotion)).toHaveBeenCalledWith(
      'surface_view',
      expect.objectContaining({ area: 'campaign_modal', element: 'modal', hook_id: 'yearend_modal' }),
    );
    const cta = document.querySelector<HTMLAnchorElement>('[data-testid="magi2-launch-modal-cta"]')!;
    expect(new URL(cta.href).searchParams.get('od_placement_id')).toBe('gui__studio__super_agent__all');
    const closeBtn = document.querySelector<HTMLButtonElement>('[data-testid="magi2-launch-modal-close"]')!;
    act(() => closeBtn.click());
    expect(seenCookie()).toBe(true);
    renderAt('/explore');
    renderAt('/agent');
    expect(modal()).toBeNull();
  });
});
