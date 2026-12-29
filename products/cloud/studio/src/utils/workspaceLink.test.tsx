// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SimpleMarkdown } from '../super-agent/SimpleMarkdown';
import { gatewayRequest } from '../motion/gatewayClient';
import { registerWorkspaceHistoryBridge } from './workspaceHistory';
import { openWorkspaceLink, resolveWorkspaceLink } from './workspaceLink';

const current = 'http://localhost:5173/agent/chat-1';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it('recognizes application routes and preserves destination parameters without embedded handoff presentation', () => {
  const target = resolveWorkspaceLink('http://127.0.0.1:5173/settings/providers?provider=account&entry_from=agent_media_signed_out&embed=1#keys', current)!;
  expect(target.href).toBe('http://localhost:5173/settings/providers?provider=account&entry_from=agent_media_signed_out#keys');
  expect(resolveWorkspaceLink('/assets/asset-1?version=v2', current)?.pathname).toBe('/assets/asset-1');
  expect(resolveWorkspaceLink('/settings/providers?embed=1', current + '?embed=1&sidebar=0')?.search).toBe('?embed=1&sidebar=0');
  for (const href of ['https://open-design.ai/pricing', 'http://127.0.0.1:4174/settings/providers',
    '/motion-api/games/demo/play/index.html', '/api/assets/a/versions/v/file', '/unknown', '#section',
    'javascript:alert(1)', 'http://user:secret@localhost:5173/settings/providers']) {
    expect(resolveWorkspaceLink(href, current)).toBeNull();
  }
});

it('opens a chat settings link through the app router, retains the return location and honors modified clicks', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const navigate = vi.fn();
  const onPreview = vi.fn();
  const release = registerWorkspaceHistoryBridge({ navigate, getLocationState: () => null, getIndex: () => 3 });
  const parent = document.createElement('div');
  parent.appendChild(host);
  // Prevent the test browser from following native modified-click links.
  parent.addEventListener('click', event => event.preventDefault());
  try {
    await act(async () => root.render(<SimpleMarkdown content="[Model settings](/settings/providers?provider=account&entry_from=agent_media_signed_out&embed=1)" onOpenWebUrl={onPreview} />));
    const link = host.querySelector('a')!;
    expect(link.target).toBe('');
    expect(link.href).not.toContain('embed=1');
    for (const modifier of ['metaKey', 'ctrlKey', 'shiftKey', 'altKey']) {
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true }));
    }
    expect(navigate).not.toHaveBeenCalled();
    await act(async () => link.click());
    expect(navigate).toHaveBeenCalledWith('/settings/providers?provider=account&entry_from=agent_media_signed_out', {
      replace: false,
      state: { openmotionHistorySource: { href: location.href, index: 3 }, openmotionSettingsSource: { href: location.href, index: 3 } },
    });
    expect(onPreview).not.toHaveBeenCalled();
  } finally {
    release();
    await act(async () => root.unmount());
  }
});

it('preserves valid tracking_context across resolved workspace links without overriding explicit valid targets or leaking invalid values', () => {
  const token = '11111111-1111-4111-8111-111111111111';
  const nextToken = '22222222-2222-4222-8222-222222222222';
  const trackedCurrent = `${current}?tracking_context=${token}`;

  const settings = resolveWorkspaceLink('/settings/providers?provider=account&entry_from=agent_media_signed_out&embed=1', trackedCurrent)!;
  expect(settings.searchParams.get('tracking_context')).toBe(token);
  expect(settings.searchParams.has('embed')).toBe(false);

  const editor = resolveWorkspaceLink('/editor/proj-1', trackedCurrent)!;
  expect(editor.searchParams.get('tracking_context')).toBe(token);

  const explicitTarget = resolveWorkspaceLink(`/settings/providers?tracking_context=${nextToken}`, trackedCurrent)!;
  expect(explicitTarget.searchParams.get('tracking_context')).toBe(nextToken);

  const invalidTarget = resolveWorkspaceLink('/settings/providers?tracking_context=not-a-uuid', trackedCurrent)!;
  expect(invalidTarget.searchParams.get('tracking_context')).toBe(token);

  const invalidCurrent = resolveWorkspaceLink('/settings/providers', `${current}?tracking_context=PRIVATE`)!;
  expect(invalidCurrent.searchParams.has('tracking_context')).toBe(false);
});

it('keeps tracking_context on in-chat workspace link navigation so subsequent gatewayRequest calls attach X-Tracking-Context', async () => {
  const token = '33333333-3333-4333-8333-333333333333';
  const originalHref = window.location.href;
  const host = document.createElement('div');
  const root = createRoot(host);
  const fetchSpy = vi.fn(async () => Response.json({ state: 'signed-out' }));
  vi.stubGlobal('fetch', fetchSpy);
  try {
    window.history.replaceState(null, '', `/agent/chat-1?tracking_context=${token}`);
    await act(async () => root.render(
      <SimpleMarkdown content="[Model settings](/settings/providers?provider=account&entry_from=agent_media_signed_out&embed=1)" />,
    ));
    const link = host.querySelector('a')!;
    expect(new URL(link.href).searchParams.get('tracking_context')).toBe(token);
    expect(link.href).not.toContain('embed=1');

    await act(async () => link.click());
    expect(window.location.pathname).toBe('/settings/providers');
    expect(new URLSearchParams(window.location.search).get('tracking_context')).toBe(token);

    await gatewayRequest('settings/account/login', 'POST', { hookId: 'settings_signin' });
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>)['X-Tracking-Context']).toBe(token);

    // Direct openWorkspaceLink callers also retain tracking_context when navigating internally.
    await openWorkspaceLink(new URL('/assets/asset-1', window.location.origin));
    expect(window.location.pathname).toBe('/assets/asset-1');
    expect(new URLSearchParams(window.location.search).get('tracking_context')).toBe(token);
  } finally {
    vi.unstubAllGlobals();
    await act(async () => root.unmount());
    window.history.replaceState(null, '', originalHref);
  }
});
