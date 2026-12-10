// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { WorkspaceCollabContext } from '@open-design/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntryNavRail, resetWorkspaceDirectoryCache } from '../../src/components/EntryNavRail';
import { SettingsDialog } from '../../src/components/SettingsDialog';
import { openFirstPartyExternalLinkFromClick } from '../../src/first-party-external-link';
import { I18nProvider } from '../../src/i18n';
import { DEFAULT_CONFIG } from '../../src/state/config';

const context = {
  workspaceId: 'ws-team',
  workspaceType: 'team',
  workspaceMemberId: 'wm-1',
  role: 'owner',
  displayName: 'Team',
  lifecycleState: 'active',
  memberStatus: 'active',
  billingState: 'active',
  permissions: {},
} as unknown as WorkspaceCollabContext;

function expectExternalEntry(testId: string) {
  const link = screen.getByTestId(testId);
  expect(link.tagName).toBe('A');
  expect(link.getAttribute('href')).toBe('https://apps.open-design.ai/');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')?.split(' ')).toEqual(['noopener', 'noreferrer']);
  expect(link.textContent?.trim()).toBe('在云端使用');
  expect(link.getAttribute('aria-label')).toBe('在云端使用 (在外部打开)');

  // The global first-party link bridge is for the marketing site, not the
  // cloud app. This must remain a normal _blank navigation so the Electron
  // window-open handler opens the system browser, with no current-tab fallback.
  const openExternal = vi.fn();
  const onClick = (event: MouseEvent) => openFirstPartyExternalLinkFromClick(event, openExternal);
  document.addEventListener('click', onClick);
  try {
    expect(fireEvent.click(link)).toBe(true);
    expect(openExternal).not.toHaveBeenCalled();
  } finally {
    document.removeEventListener('click', onClick);
  }
}

beforeEach(() => {
  localStorage.clear();
  resetWorkspaceDirectoryCache();
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/messages?')) {
      return Response.json({ messages: [], nextCursor: null, unreadCount: 0 });
    }
    if (url.includes('/status')) return Response.json({ loggedIn: false });
    if (url === '/api/codex-pets') return Response.json({ pets: [], rootDir: '' });

    return Response.json({ items: [] });
  }));
});

afterEach(() => {
  cleanup();
  resetWorkspaceDirectoryCache();
  vi.unstubAllGlobals();
});

describe('optional cloud entry', () => {
  it.each([['signed out', null], ['signed in', context]] as const)(
    'keeps the local Home and Settings routes intact (%s)',
    (_name, workspace) => {
      const onViewChange = vi.fn();
      const onOpenSettings = vi.fn();
      render(
        <I18nProvider initial="zh-CN">
          <EntryNavRail
            view="home"
            open
            context={workspace}
            billing={null}
            onViewChange={onViewChange}
            onNewProject={vi.fn()}
            onOpenSettings={onOpenSettings}
          />
        </I18nProvider>,
      );

      expectExternalEntry('home-cloud-entry');
      expect(onViewChange).not.toHaveBeenCalled();
      expect(onOpenSettings).not.toHaveBeenCalled();
      expect(screen.getByTestId('entry-nav-home').getAttribute('aria-current')).toBe('page');
      fireEvent.click(screen.getByTestId('entry-nav-drafts'));
      expect(onViewChange).toHaveBeenCalledWith('drafts');
      fireEvent.click(screen.getByTestId('entry-settings-button'));
      expect(onOpenSettings).toHaveBeenCalledOnce();
    },
  );

  it('keeps the link inert when the Home rail is collapsed', () => {
    render(
      <I18nProvider initial="zh-CN">
        <EntryNavRail
          view="home"
          open={false}
          context={null}
          billing={null}
          onViewChange={vi.fn()}
          onNewProject={vi.fn()}
        />
      </I18nProvider>,
    );
    const rail = screen.getByTestId('home-cloud-entry').closest('nav');
    expect(rail?.hasAttribute('inert')).toBe(true);
    expect(rail?.getAttribute('aria-hidden')).toBe('true');
  });

  it('does not add an external entry to the welcome flow', () => {
    render(
      <I18nProvider initial="zh-CN">
        <SettingsDialog
          welcome
          initial={{ ...DEFAULT_CONFIG }}
          agents={[]}
          daemonLive
          appVersionInfo={null}
          initialSection="general"
          onPersist={vi.fn()}
          onPersistComposioKey={vi.fn()}
          onClose={vi.fn()}
          onRefreshAgents={vi.fn()}
        />
      </I18nProvider>,
    );
    expect(screen.queryByTestId('settings-cloud-entry')).toBeNull();
  });

  it.each(['page', 'modal'] as const)('opens outside Settings (%s)', (presentation) => {
    const onPersist = vi.fn();
    const onClose = vi.fn();
    render(
      <I18nProvider initial="zh-CN">
        <SettingsDialog
          presentation={presentation}
          initial={{ ...DEFAULT_CONFIG }}
          agents={[]}
          daemonLive
          appVersionInfo={null}
          initialSection="general"
          onPersist={onPersist}
          onPersistComposioKey={vi.fn()}
          onClose={onClose}
          onRefreshAgents={vi.fn()}
        />
      </I18nProvider>,
    );
    expectExternalEntry('settings-cloud-entry');
    expect(onPersist).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
