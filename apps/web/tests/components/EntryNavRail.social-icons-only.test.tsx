// @vitest-environment jsdom
//
// OPEND-3180: the Discord / X / mail links at the foot of the entry rail show
// only their icons. The visible names are gone on both the signed-in account
// dock and its signed-out (local shell) twin; each link keeps an accessible
// name and surfaces the same copy through the shared `.od-tooltip` layer, and
// the click targets are unchanged.

import { act, cleanup, render, screen } from '@testing-library/react';
import type { WorkspaceCollabContext } from '@open-design/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntryNavRail, resetWorkspaceDirectoryCache } from '../../src/components/EntryNavRail';
import { WORKSPACE_CHROME_ACCOUNT_ACTIONS_ID } from '../../src/components/workspaceChromeActions';
import { resetProjectRunStatusStore } from '../../src/hooks/useProjectRunStatuses';
import { I18nProvider, type Locale } from '../../src/i18n';

function teamContext(): WorkspaceCollabContext {
  return {
    workspaceId: 'ws-team',
    workspaceType: 'team',
    workspaceMemberId: 'wm-1',
    role: 'owner',
    memberStatus: 'active',
    lifecycleState: 'active',
    billingState: 'active',
    planId: 'team_plus',
    displayName: 'Leaf',
    seatSummary: { seatLimit: 5, usedSeats: 1, availableSeats: 4, isSeatFull: false },
    permissions: { canInviteMembers: true, canViewWorkspaceSettings: true },
  } as unknown as WorkspaceCollabContext;
}

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/messages?')) {
        return Response.json({ messages: [], nextCursor: null, unreadCount: 0 });
      }
      if (url.includes('/status')) return Response.json({ loggedIn: false });
      if (url.includes('/api/runs?')) return Response.json({ runs: [], awaitingInputProjectIds: [] });
      return Response.json({ items: [] });
    }),
  );
}

function renderRail(context: WorkspaceCollabContext | null, locale: Locale = 'en') {
  return render(
    <I18nProvider initial={locale}>
      <EntryNavRail
        view="home"
        onViewChange={() => {}}
        onNewProject={() => {}}
        open
        context={context}
        billing={null}
        footerNotice={context ? undefined : <div data-testid="local-sign-in-card">Sign in</div>}
      />
    </I18nProvider>,
  );
}

let chromeActionsHost: HTMLDivElement;

beforeEach(() => {
  localStorage.clear();
  resetWorkspaceDirectoryCache();
  resetProjectRunStatusStore();
  stubFetch();
  const chrome = document.createElement('header');
  chrome.className = 'workspace-tabs-chrome';
  chromeActionsHost = document.createElement('div');
  chromeActionsHost.id = WORKSPACE_CHROME_ACCOUNT_ACTIONS_ID;
  chrome.append(chromeActionsHost);
  document.body.append(chrome);
});

afterEach(() => {
  cleanup();
  resetWorkspaceDirectoryCache();
  resetProjectRunStatusStore();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.querySelector('.workspace-tabs-chrome')?.remove();
});

describe('entry rail footer omits the retired social icon row', () => {
  it.each(['en', 'zh-CN', 'zh-TW'] as const)('%s does not render the bottom social links in either account state', async (locale) => {
    for (const context of [null, teamContext()]) {
      const view = renderRail(context, locale);
      await act(async () => {});
      expect(screen.queryByTestId('entry-nav-rail-social')).toBeNull();
      expect(screen.queryByTestId('entry-nav-rail-discord')).toBeNull();
      view.unmount();
    }
  });
});
