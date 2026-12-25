// @vitest-environment jsdom
// #9730: signed out there is no workspace switcher at the top of the rail, so
// a self-hosted install that sets OD_INSTANCE_NAME shows that name there. With
// no name configured the rail looks exactly as before.

import { act, cleanup, render, screen } from '@testing-library/react';
import type { WorkspaceCollabContext } from '@open-design/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntryNavRail, resetWorkspaceDirectoryCache } from '../../src/components/EntryNavRail';
import { I18nProvider } from '../../src/i18n';
import { loadInstanceName, resetInstanceNameCache } from '../../src/state/instance-name';

function renderRail(context: WorkspaceCollabContext | null = null) {
  return render(
    <I18nProvider initial="en">
      <EntryNavRail
        view="home"
        onViewChange={() => {}}
        onNewProject={() => {}}
        open
        context={context}
        billing={null}
      />
    </I18nProvider>,
  );
}

function stubDaemon(instanceName: string | null) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/version') {
      return Response.json({
        version: { version: '1.2.3', channel: 'stable', packaged: false, platform: 'linux', arch: 'x64' },
        instance: { name: instanceName },
      });
    }
    if (url.includes('/status')) return Response.json({ loggedIn: false });
    return Response.json({ items: [] });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  localStorage.clear();
  resetWorkspaceDirectoryCache();
  resetInstanceNameCache();
});

afterEach(() => {
  cleanup();
  resetWorkspaceDirectoryCache();
  resetInstanceNameCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('EntryNavRail instance name', () => {
  it('shows nothing extra when the daemon reports no instance name', async () => {
    const fetchMock = stubDaemon(null);
    renderRail();

    // Settle the same shared request the rail is waiting on.
    await act(async () => {
      await expect(loadInstanceName()).resolves.toBeNull();
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/version');
    expect(screen.queryByTestId('entry-nav-instance-name')).toBeNull();
  });

  it('names the installation at the top of the signed-out rail, as plain text', async () => {
    const name = `Atelier Éloïse — "staging" <b>2</b> & co.`;
    stubDaemon(name);
    renderRail();

    const label = await screen.findByTestId('entry-nav-instance-name');
    expect(label.textContent).toBe(`A${name}`);
    expect(label.getAttribute('title')).toBe(name);
    expect(label.querySelector('.entry-nav-rail__team-name')?.textContent).toBe(name);
    // Rendered as text: the angle brackets did not turn into markup.
    expect(label.querySelector('b')).toBeNull();
    expect(label.tagName).toBe('DIV');
  });

  it('uses the first character, not half a surrogate pair, for the avatar', async () => {
    stubDaemon('\u{1F3A8} Studio');
    renderRail();

    const label = await screen.findByTestId('entry-nav-instance-name');
    expect(label.querySelector('.entry-nav-rail__team-avatar')?.textContent).toBe('\u{1F3A8}');
  });
});
