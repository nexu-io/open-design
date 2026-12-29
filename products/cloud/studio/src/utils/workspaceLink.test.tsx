// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SimpleMarkdown } from '../super-agent/SimpleMarkdown';
import { gatewayRequest } from '../motion/gatewayClient';
import { createPublicBase, renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { isSpaRoutePath } from '../../../shared/spa-routes';
import { registerStudioRoutes } from './publicBase';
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

it('intercepts merged-site /studio/* studio routes via SPA navigation while leaving public-site and API URLs alone', async () => {
  const origin = window.location.origin;
  const mergedBase = createPublicBase({
    origin,
    pagePrefix: '/studio',
    apiPrefix: '/studio',
    authPrefix: '/studio',
    assetPrefix: '/studio',
  })!;
  document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta(mergedBase));
  resetPublicBaseCache();
  registerStudioRoutes(isSpaRoutePath);

  const mergedCurrent = `${origin}/studio/agent/chat-1`;
  const host = document.createElement('div');
  const root = createRoot(host);
  const navigate = vi.fn();
  const release = registerWorkspaceHistoryBridge({ navigate, getLocationState: () => null, getIndex: () => 2 });
  const originalHref = window.location.href;
  try {
    expect(resolveWorkspaceLink('/studio/design/', mergedCurrent)?.pathname).toBe('/studio/design/');
    expect(resolveWorkspaceLink('/studio/design/?scene=deck', mergedCurrent)?.href).toBe(`${origin}/studio/design/?scene=deck`);
    expect(resolveWorkspaceLink('/studio/motion/', mergedCurrent)?.pathname).toBe('/studio/motion/');
    expect(resolveWorkspaceLink('/studio/tv/projects/p1/canvas/c1?mode=edit', mergedCurrent)?.href)
      .toBe(`${origin}/studio/tv/projects/p1/canvas/c1?mode=edit`);
    expect(resolveWorkspaceLink('/studios/design?scene=deck', mergedCurrent)?.href)
      .toBe(`${origin}/studio/design/?scene=deck`);
    expect(resolveWorkspaceLink('/settings/providers?embed=1', mergedCurrent)?.href)
      .toBe(`${origin}/studio/settings/providers`);

    for (const ignored of [
      '/pricing',
      `${origin}/pricing`,
      `${origin}/`,
      '/studio/api/assets/a/versions/v/file',
      '/studio/auth/login',
      '/studio/unknown',
    ]) {
      expect(resolveWorkspaceLink(ignored, mergedCurrent), ignored).toBeNull();
    }

    window.history.replaceState(null, '', '/studio/agent/chat-1');
    await act(async () => root.render(
      <SimpleMarkdown content="[Open Design](/studio/design/?scene=deck)" />,
    ));
    const link = host.querySelector('a')!;
    expect(link.target).toBe('');
    expect(new URL(link.href).pathname).toBe('/studio/design/');
    expect(new URL(link.href).search).toBe('?scene=deck');
    await act(async () => link.click());
    expect(navigate).toHaveBeenCalledWith('/studios/design?scene=deck', {
      replace: false,
      state: { openmotionHistorySource: { href: location.href, index: 2 }, openmotionSettingsSource: null },
    });
  } finally {
    release();
    await act(async () => root.unmount());
    document.head.querySelectorAll('meta[name="od-public-base"]').forEach(node => node.remove());
    resetPublicBaseCache();
    window.history.replaceState(null, '', originalHref);
  }
});
