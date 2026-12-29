// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const reportedEvents = vi.hoisted(() => [] as Array<{ event: string; properties: Record<string, unknown> }>);

vi.mock('../motion/reporting', async importOriginal => {
  const actual = await importOriginal<typeof import('../motion/reporting')>();
  return {
    ...actual,
    send: vi.fn((event: string, properties: Record<string, unknown>) => {
      reportedEvents.push({ event, properties });
    }),
  };
});

import { normalizeHookId } from '../../../tracking/v2/contract.ts';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import { I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { bundledGames, gameApi } from '../motion/game/gameCatalog';
import { persistGameCopy, resetGameSkinsForTest } from '../motion/game/gameSkins';
import { publishAccountAttribution } from '../motion/pageTracking';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } from '../motion/trackingV2';
import { buildShareOnXUrl, WebPublishPopover } from './WebPublishPopover';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function flushUi(ticks = 6) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  reportedEvents.length = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  resetGameSkinsForTest();
  setCachedCloudDisklessMode(null);
  vi.restoreAllMocks();
});

it('signs in with OpenDesign in-place and automatically deploys and copies the live share link', async () => {
  let signedIn = false;
  let published = false;
  const shareUrl = 'https://open-design.app/artifact/11111111-1111-5111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const fetchCalls: string[] = [];

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    fetchCalls.push(`${method} ${url}`);
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({
        state: signedIn ? 'signed-in' : 'signed-out',
        ...(signedIn ? { user: { id: 'u1', email: 'maker@example.com' } } : {}),
        consoleUrl: 'https://open-design.app',
      });
    }
    if (url.endsWith('/motion-api/settings/account/login') && method === 'POST') {
      signedIn = true;
      return jsonResponse({
        state: 'signed-in',
        user: { id: 'u1', email: 'maker@example.com' },
        consoleUrl: 'https://open-design.app',
      });
    }
    if (url.endsWith('/motion-api/web-publish/game/g1') && method === 'GET') {
      return jsonResponse({
        targetKind: 'game',
        targetId: 'g1',
        projectId: 'g1',
        title: 'Star Drift',
        accountSignedIn: signedIn,
        accountState: signedIn ? 'signed-in' : 'signed-out',
        freshness: published ? 'fresh' : 'unknown',
        fileCount: 3,
        totalBytes: 2048,
        bundledAssetCount: 1,
        entryPath: 'index.html',
        publications: [],
        deployments: [],
        active: published
          ? {
              schemaVersion: 1,
              targetKind: 'game',
              targetId: 'g1',
              cloudProjectId: '11111111-1111-5111-8111-111111111111',
              projectId: 'g1',
              filePath: 'index.html',
              entryPath: 'index.html',
              name: 'Star Drift',
              workspaceId: 'ws_1',
              workspaceName: 'Maker Personal',
              ownerMemberId: 'm_1',
              resourceId: 'res_1',
              sourceFileId: 'sf_1',
              sourceKey: 'sk_1',
              slug: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              version: 1,
              versionId: 'v1',
              status: 'published',
              url: shareUrl,
              publishedAt: 1700000000000,
              updatedAt: 1700000000000,
              fileCount: 3,
              totalBytes: 2048,
              bundledAssetCount: 1,
              contentFingerprint: 'fp-1',
              sourceRevision: '1',
            }
          : null,
      });
    }
    if (url.endsWith('/motion-api/web-publish/game/g1') && method === 'POST') {
      published = true;
      const pub = {
        schemaVersion: 1,
        targetKind: 'game',
        targetId: 'g1',
        cloudProjectId: '11111111-1111-5111-8111-111111111111',
        projectId: 'g1',
        filePath: 'index.html',
        entryPath: 'index.html',
        name: 'Star Drift',
        workspaceId: 'ws_1',
        workspaceName: 'Maker Personal',
        ownerMemberId: 'm_1',
        resourceId: 'res_1',
        sourceFileId: 'sf_1',
        sourceKey: 'sk_1',
        slug: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        version: 1,
        versionId: 'v1',
        status: 'published',
        url: shareUrl,
        publishedAt: 1700000000000,
        updatedAt: 1700000000000,
        fileCount: 3,
        totalBytes: 2048,
        bundledAssetCount: 1,
        contentFingerprint: 'fp-1',
        sourceRevision: '1',
      };
      return jsonResponse({ publication: pub, deployment: pub, url: shareUrl, updated: false });
    }
    if (url.includes('/motion-api/providers')) {
      return jsonResponse({ providers: [] });
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);

  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });

  const notifications: string[] = [];
  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover
          targetKind="game"
          targetId="g1"
          title="Star Drift"
          onNotify={msg => notifications.push(msg)}
        />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  expect(trigger).toBeTruthy();

  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  expect(popover).toBeTruthy();
  expect(popover.textContent).toContain('Share');
  const signInBtn = Array.from(popover.querySelectorAll('button')).find(b =>
    b.textContent?.includes('Sign in with OpenDesign'),
  ) as HTMLButtonElement;
  expect(signInBtn).toBeTruthy();

  await act(async () => {
    signInBtn.click();
  });
  await flushUi();

  expect(fetchCalls).toContain('POST /motion-api/settings/account/login');
  expect(fetchCalls).toContain('POST /motion-api/web-publish/game/g1');
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining(shareUrl));
  expect(popover.textContent).toContain(shareUrl);
  expect(popover.textContent).toContain('Share link copied');
  expect(notifications).toContain('Deployed and copied share link');

  const signInReport = reportedEvents.find(e => e.event === 'web_publish_result' && e.properties.action === 'sign_in');
  expect(signInReport?.properties).toMatchObject({ outcome: 'success', account_state: 'signed_in', is_guest: false });
  const publishReport = reportedEvents.find(e => e.event === 'web_publish_result' && e.properties.action === 'publish');
  expect(publishReport?.properties).toMatchObject({ outcome: 'success', account_state: 'signed_in', is_guest: false });
});

it('renders Link access switch, Update live link when outdated, new_link rotation when stopped, and compact trigger', async () => {
  const shareUrl = 'https://open-design.app/artifact/des_2/22222222-2222-4222-8222-222222222222';
  const rotatedUrl = 'https://open-design.app/artifact/des_2/33333333-3333-4333-8333-333333333333';
  let linkStatus: 'published' | 'stopped' = 'published';
  let currentUrl = shareUrl;
  const deployModes: string[] = [];

  const makeRecord = (status: 'published' | 'stopped', url: string, fp = 'fp-old') => ({
    schemaVersion: 1 as const,
    targetKind: 'design' as const,
    targetId: 'des_2',
    cloudProjectId: 'des_2',
    projectId: 'des_2',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'Drift Two',
    workspaceId: 'ws_2',
    workspaceName: 'Pro Space',
    ownerMemberId: 'm_2',
    resourceId: 'res_2',
    sourceFileId: 'sf_2',
    sourceKey: 'sk_2',
    slug: url.split('/').pop()!,
    version: 2,
    versionId: 'v2',
    status,
    url,
    publishedAt: 1700000001000,
    updatedAt: 1700000001000,
    fileCount: 4,
    totalBytes: 4096,
    bundledAssetCount: 2,
    contentFingerprint: fp,
    sourceRevision: 'rev-2',
  });

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({
        state: 'signed-in',
        user: { id: 'u2', email: 'pro@example.com' },
        consoleUrl: 'https://open-design.app',
      });
    }
    if (url.includes('/motion-api/web-publish/design/des_2') && method === 'GET') {
      const pub = makeRecord(linkStatus, currentUrl);
      return jsonResponse({
        targetKind: 'design',
        targetId: 'des_2',
        projectId: 'des_2',
        title: 'Drift Two',
        accountSignedIn: true,
        accountState: 'signed-in',
        accountEmail: 'pro@example.com',
        freshness: 'outdated',
        fileCount: 4,
        totalBytes: 4096,
        bundledAssetCount: 2,
        entryPath: 'index.html',
        publications: [pub],
        deployments: [pub],
        active: pub,
      });
    }
    if (url.endsWith('/motion-api/web-publish/design/des_2') && method === 'DELETE') {
      linkStatus = 'stopped';
      const pub = makeRecord('stopped', currentUrl);
      return jsonResponse({ publication: pub, deployment: pub });
    }
    if (url.endsWith('/motion-api/web-publish/design/des_2') && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { deployMode?: string };
      if (body.deployMode) deployModes.push(body.deployMode);
      linkStatus = 'published';
      if (body.deployMode === 'new_link') currentUrl = rotatedUrl;
      const pub = makeRecord('published', currentUrl, 'fp-new');
      return jsonResponse({ publication: pub, deployment: pub, url: currentUrl, updated: true });
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  }));

  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover compact targetKind="design" targetId="des_2" title="Drift Two" />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger--compact') as HTMLButtonElement;
  expect(trigger).toBeTruthy();

  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  expect(popover).toBeTruthy();
  const toggle = popover.querySelector('[role="switch"]') as HTMLButtonElement;
  expect(toggle).toBeTruthy();
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(popover.textContent).toContain('Changes pending');
  expect(popover.textContent).toContain(shareUrl);
  expect(popover.textContent).toContain('Update live link');
  expect(popover.textContent).toContain('4 files · +2');

  // Turn Link access OFF -> stop share link (DELETE).
  await act(async () => {
    toggle.click();
  });
  await flushUi();

  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(popover.textContent).toContain('The link is disabled');
  const newLinkBtn = Array.from(popover.querySelectorAll('button')).find(b =>
    b.textContent?.includes('Publish new link'),
  ) as HTMLButtonElement;
  expect(newLinkBtn).toBeTruthy();

  // Rotate to a brand new link via deployMode="new_link".
  await act(async () => {
    newLinkBtn.click();
  });
  await flushUi();

  expect(deployModes).toContain('new_link');
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(popover.textContent).toContain(rotatedUrl);
  expect(popover.textContent).toContain('Up to date');
});

it('shows an actionable error instead of raw Failed to fetch when the local service is unreachable', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/motion-api/settings/account')) {
        return jsonResponse({ state: 'signed-in', consoleUrl: 'https://open-design.app' });
      }
      if (url.includes('/motion-api/web-publish/')) {
        throw new TypeError('Failed to fetch');
      }
      return jsonResponse({});
    }),
  );

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover compact targetKind="game" targetId="knit-yarn-unravel" title="Knit Yarn Unravel" />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger--compact') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  const alert = popover.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain(
    'Could not reach the local OpenMotion service. Make sure the server is running and refresh the page.',
  );
  expect(alert?.textContent).not.toBe('Failed to fetch');
});

it('OPEND-6865: shows a cloud-appropriate network error copy in cloud diskless mode instead of local OpenMotion service', async () => {
  setCachedCloudDisklessMode(true);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/web-publish/')) {
        throw new TypeError('Failed to fetch');
      }
      return jsonResponse({});
    }),
  );

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover compact targetKind="game" targetId="knit-yarn-unravel" title="Knit Yarn Unravel" />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger--compact') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  const alert = popover.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain(
    'Could not reach the cloud service. Check your connection and try again.',
  );
  expect(alert?.textContent).not.toContain('local OpenMotion');
});

it('displays pack optimization summary badge when game bundle reduces file count and size', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/motion-api/settings/account')) {
        return jsonResponse({
          state: 'signed-in',
          user: { id: 'u3', email: 'maker@example.com' },
          consoleUrl: 'https://open-design.app',
        });
      }
      if (url.includes('/motion-api/web-publish/')) {
        return jsonResponse({
          targetKind: 'game',
          targetId: 'idle-big-boss',
          projectId: 'idle-big-boss',
          title: 'Idle Big Boss',
          accountSignedIn: true,
          accountState: 'signed-in',
          accountEmail: 'maker@example.com',
          freshness: 'unknown',
          fileCount: 24,
          totalBytes: 15_600_000,
          bundledAssetCount: 0,
          optimization: {
            originalFileCount: 1084,
            optimizedFileCount: 24,
            originalBytes: 20_600_000,
            optimizedBytes: 15_600_000,
            savedBytes: 5_000_000,
            packCount: 14,
            packedAssetCount: 1068,
            deduplicatedCount: 12,
            treeShakenModules: 0,
            minifiedFiles: 400,
            optimizedMediaCount: 8,
          },
          publications: [],
          deployments: [],
          active: null,
        });
      }
      return jsonResponse({});
    }),
  );

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover targetKind="game" targetId="idle-big-boss" title="Idle Big Boss" />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  const optSummary = popover.querySelector('.om-web-publish-opt-summary');
  expect(optSummary?.textContent).toContain('Optimized · 1,084 → 24 files');
  expect(optSummary?.textContent).toContain('Saved 4.8 MB');
  expect(popover.textContent).toContain('24 files');
});

it('publishes with the hosted web session and refreshes an outdated game without desktop account calls', async () => {
  setCachedCloudDisklessMode(true);
  const url = 'https://preview.games.test/share/game/slug/index.html';
  const publication = { url, status: 'published', filePath: 'index.html', sourceRevision: '2' };
  const methods: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe('/motion-api/web-publish/game/game-1');
    expect(init?.credentials).toBe('same-origin');
    methods.push(init?.method ?? 'GET');
    if (init?.method === 'POST') expect(JSON.parse(String(init.body)).revision).toBe('2');
    return jsonResponse(init?.method === 'POST' ? { publication, deployment: publication, url, updated: true }
      : { active: publication, accountSignedIn: true, publications: [publication], freshness: 'outdated' });
  }));
  await act(async () => root!.render(
    <I18nProvider initialLocale="en"><WebPublishPopover targetKind="game" targetId="game-1" revision="2" autoOpen /></I18nProvider>,
  ));
  await flushUi();
  expect(document.body.textContent).toContain('Changes pending');
  const update = [...document.body.querySelectorAll('button')].find(button => button.textContent?.includes('Update live link'));
  expect(update).toBeTruthy();
  await act(async () => update!.click());
  await flushUi();
  expect(document.body.textContent).toContain('Up to date');
  expect(methods).toEqual(['GET', 'POST']);
});

it('scopes Share status and publish requests to a pinned historical game revision when pinRevision=true (SA-09)', async () => {
  setCachedCloudDisklessMode(true);
  const url = 'https://preview.games.test/share/game/slug/index.html';
  const publication = { url, status: 'published', filePath: 'index.html', sourceRevision: '18' };
  const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
    calls.push({ method, url: String(input), body });
    if (method === 'POST') {
      return jsonResponse({ publication, deployment: publication, url, updated: true });
    }
    return jsonResponse({ active: null, accountSignedIn: true, publications: [], freshness: 'unknown' });
  }));
  await act(async () => root!.render(
    <I18nProvider initialLocale="en">
      <WebPublishPopover targetKind="game" targetId="game-sa09" revision="18" pinRevision autoOpen />
    </I18nProvider>,
  ));
  await flushUi();
  expect(calls[0]).toEqual({ method: 'GET', url: '/motion-api/web-publish/game/game-sa09?revision=18', body: undefined });
  const deploy = [...document.body.querySelectorAll('button')].find(button => button.textContent?.includes('Deploy & copy link'));
  expect(deploy).toBeTruthy();
  await act(async () => deploy!.click());
  await flushUi();
  expect(calls[1]?.method).toBe('POST');
  expect(calls[1]?.body).toMatchObject({ revision: '18', pinRevision: true, deployMode: 'publish' });
});

it('publishes, copies, updates, closes and reopens a Motion preview with the browser session', async () => {
  setCachedCloudDisklessMode(true);
  const url = 'https://preview.example.test/share/motion/same-link/index.html';
  const copy = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
  const actions: string[] = [];
  const notify = vi.fn();
  const rotatedUrl = url.replace('same-link', 'new-link');
  let publication: { status: string; url: string | null; slug: string } | null = null;
  let freshness = 'unknown';
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input).split('?')[0]).toBe('/motion-api/web-publish/motion/reel');
    expect(init?.credentials).toBe('same-origin');
    if (!init?.method || init.method === 'GET') {
      return jsonResponse({ active: publication, publications: publication ? [publication] : [], freshness, accountSignedIn: true });
    }
    const action = init.method === 'DELETE' ? 'stop' : JSON.parse(String(init.body)).deployMode;
    actions.push(action);
    publication = { status: action === 'stop' ? 'stopped' : 'published', url: action === 'stop' ? null : action === 'new_link' ? rotatedUrl : url, slug: action === 'new_link' ? 'new-link' : 'same-link' };
    freshness = 'current';
    return jsonResponse({ publication, deployment: publication, url: publication.url });
  });
  vi.stubGlobal('fetch', fetch);
  await act(async () => root!.render(
    <I18nProvider initialLocale="en"><WebPublishPopover targetKind="motion" targetId="reel" onNotify={notify} autoOpen /></I18nProvider>,
  ));
  await flushUi();
  async function click(selector: string, label?: string) {
    const button = [...document.querySelectorAll<HTMLButtonElement>(selector)].find(b => !label || b.textContent?.includes(label));
    expect(button).toBeTruthy();
    await act(async () => button!.click());
    await flushUi();
  }
  await click('button', 'Publish project preview & copy link');
  expect(copy).toHaveBeenCalledWith(expect.stringContaining(url));
  expect(document.querySelector('a[aria-label="Open in new window"]')?.getAttribute('href')).toBe(url);
  freshness = 'outdated';
  await click('button[aria-label="Refresh status"]');
  expect(document.body.textContent).toContain('Changes pending');
  expect(document.body.textContent).toContain('Read-only preview of the published project snapshot. Viewers cannot edit. Updating keeps this link.');
  expect(document.body.textContent).toContain('Updates this link with your current saved project.');
  await click('button', 'Update preview link');
  expect(document.body.textContent).toContain('Up to date');
  await click('button[role="switch"]');
  expect(document.body.textContent).toContain('Reopening restores the previously published snapshot on the same link.');
  expect(document.body.textContent).toContain('Publishing a new link uses your current saved project with a new address.');
  await click('button', 'Reopen previous snapshot');
  expect(notify).toHaveBeenCalledWith('Previous snapshot restored on the same link', 'info');
  expect(document.querySelector('a[aria-label="Open in new window"]')?.getAttribute('href')).toBe(url);
  await click('button[role="switch"]');
  await click('button', 'Publish new link');
  expect(document.querySelector('a[aria-label="Open in new window"]')?.getAttribute('href')).toBe(rotatedUrl);
  expect(actions).toEqual(['publish', 'publish', 'stop', 'resume', 'stop', 'new_link']);
  expect(reportedEvents.filter(e => e.event === 'web_publish_result').map(e => e.properties.action)).toEqual(actions);
  expect(fetch.mock.calls.every(([url]) => String(url).startsWith('/motion-api/web-publish/motion/reel'))).toBe(true);
});

it('publishes, copies, updates, closes and reopens a Design preview with the browser session without desktop account calls (OPEND-6932)', async () => {
  setCachedCloudDisklessMode(true);
  const url = 'https://preview.example.test/share/design/design-link/index.html';
  const copy = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
  const actions: string[] = [];
  let publication: { status: string; url: string | null; slug: string; filePath: string } | null = null;
  let freshness = 'unknown';
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input).split('?')[0]).toBe('/motion-api/web-publish/design/proto-1');
    expect(init?.credentials).toBe('same-origin');
    if (!init?.method || init.method === 'GET') {
      return jsonResponse({
        targetKind: 'design',
        targetId: 'proto-1',
        projectId: 'proto-1',
        active: publication,
        publications: publication ? [publication] : [],
        deployments: publication ? [publication] : [],
        freshness,
        accountSignedIn: true,
      });
    }
    const action = init.method === 'DELETE' ? 'stop' : JSON.parse(String(init.body)).deployMode;
    actions.push(action);
    publication = {
      status: action === 'stop' ? 'stopped' : 'published',
      url: action === 'stop' ? null : url,
      slug: 'design-link',
      filePath: 'index.html',
    };
    freshness = 'current';
    return jsonResponse({ publication, deployment: publication, url: publication.url });
  });
  vi.stubGlobal('fetch', fetch);
  await act(async () => root!.render(
    <I18nProvider initialLocale="en">
      <WebPublishPopover targetKind="design" targetId="proto-1" filePath="index.html" autoOpen />
    </I18nProvider>,
  ));
  await flushUi();
  async function click(selector: string, label?: string) {
    const button = [...document.querySelectorAll<HTMLButtonElement>(selector)].find(b => !label || b.textContent?.includes(label));
    expect(button).toBeTruthy();
    await act(async () => button!.click());
    await flushUi();
  }
  await click('button', 'Deploy & copy link');
  expect(copy).toHaveBeenCalledWith(expect.stringContaining(url));
  expect(document.querySelector('a[aria-label="Open in new window"]')?.getAttribute('href')).toBe(url);
  expect(document.body.textContent).not.toContain('Share your link to invite players');
  freshness = 'outdated';
  await click('button[aria-label="Refresh status"]');
  expect(document.body.textContent).toContain('Changes pending');
  await click('button', 'Update live link');
  expect(document.body.textContent).toContain('Up to date');
  await click('button[role="switch"]');
  expect(document.body.textContent).toContain('The link is disabled');
  await click('button', 'Reopen share link');
  expect(document.querySelector('a[aria-label="Open in new window"]')?.getAttribute('href')).toBe(url);
  expect(actions).toEqual(['publish', 'publish', 'stop', 'resume']);
  expect(fetch.mock.calls.every(([calledUrl]) => String(calledUrl).startsWith('/motion-api/web-publish/design/proto-1'))).toBe(true);
});

it.each([true, false])('waits for the last edit before updating the live link (save succeeds: %s)', async succeeds => {
  setCachedCloudDisklessMode(true);
  const game = { ...bundledGames[0], id: 'my-copy', shelfProjectId: 'shelf-copy', shelfRevision: 'r1' };
  const published: string[] = [];
  const publication = { status: 'published', url: 'https://preview.test/game/copy', sourceRevision: 'r0' };
  vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') published.push(JSON.parse(String(init.body)).revision);
    return jsonResponse(init?.method === 'POST' ? { publication, deployment: publication, url: publication.url }
      : { active: publication, accountSignedIn: true, publications: [publication], freshness: 'outdated' });
  }));
  await act(async () => root!.render(
    <I18nProvider initialLocale="en"><WebPublishPopover targetKind="game" targetId={game.id} revision="r1" autoOpen /></I18nProvider>,
  ));
  await flushUi();
  const deferred = Promise.withResolvers<typeof game>();
  vi.spyOn(gameApi, 'saveRemixState').mockImplementation(() => deferred.promise);
  const saving = persistGameCopy(game, { params: { time: 90 } }).catch(() => {});
  const update = [...document.body.querySelectorAll('button')].find(button => button.textContent?.includes('Update live link'));
  await act(async () => update!.click());
  expect(published).toEqual([]);
  await act(async () => {
    if (succeeds) deferred.resolve({ ...game, shelfRevision: 'r2' });
    else deferred.reject(new Error('Save conflict'));
    await saving;
  });
  await flushUi();
  expect(published).toEqual(succeeds ? ['r2'] : []);
  if (!succeeds) expect(document.body.textContent).toContain('Save conflict');
});

it('does not claim clipboard success when async post-publish copy is rejected, shows confirmation state with manual copy and Share on X, and reports real copy outcome', async () => {
  const shareUrl = 'https://open-design.app/artifact/11111111-1111-5111-8111-111111111111/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa?kind=game&product=opengame&od_entry_source=opengame_share_play';
  let published = false;

  const makePub = () => ({
    schemaVersion: 1 as const,
    targetKind: 'game' as const,
    targetId: 'g-clip',
    cloudProjectId: '11111111-1111-5111-8111-111111111111',
    projectId: 'g-clip',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'Neon Dash',
    workspaceId: 'ws_1',
    workspaceName: 'Maker Personal',
    ownerMemberId: 'm_1',
    resourceId: 'res_1',
    sourceFileId: 'sf_1',
    sourceKey: 'sk_1',
    slug: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    version: 1,
    versionId: 'v1',
    status: 'published' as const,
    url: shareUrl,
    publishedAt: 1700000000000,
    updatedAt: 1700000000000,
    fileCount: 2,
    totalBytes: 1024,
    bundledAssetCount: 0,
    contentFingerprint: 'fp-clip',
    sourceRevision: '1',
  });

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({
        state: 'signed-in',
        user: { id: 'u1', email: 'maker@example.com' },
        consoleUrl: 'https://open-design.app',
      });
    }
    if (url.includes('/motion-api/web-publish/game/g-clip') && method === 'GET') {
      const active = published ? makePub() : null;
      return jsonResponse({
        targetKind: 'game',
        targetId: 'g-clip',
        projectId: 'g-clip',
        title: 'Neon Dash',
        accountSignedIn: true,
        accountState: 'signed-in',
        freshness: published ? 'fresh' : 'unknown',
        fileCount: 2,
        totalBytes: 1024,
        bundledAssetCount: 0,
        entryPath: 'index.html',
        publications: active ? [active] : [],
        deployments: active ? [active] : [],
        active,
      });
    }
    if (url.endsWith('/motion-api/web-publish/game/g-clip') && method === 'POST') {
      published = true;
      const pub = makePub();
      return jsonResponse({ publication: pub, deployment: pub, url: shareUrl, updated: false });
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  }));

  // First call (auto-copy after async publish) fails with NotAllowedError; second call (real click) succeeds.
  const writeText = vi.fn()
    .mockRejectedValueOnce(new DOMException('Write permission denied.', 'NotAllowedError'))
    .mockResolvedValueOnce(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });

  const notifications: Array<{ message: string; variant?: 'info' | 'error' }> = [];
  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover
          targetKind="game"
          targetId="g-clip"
          title="Neon Dash"
          onNotify={(message, variant) => notifications.push({ message, variant })}
        />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  const deployBtn = Array.from(popover.querySelectorAll('button')).find(b =>
    b.textContent?.includes('Deploy & copy link'),
  ) as HTMLButtonElement;
  expect(deployBtn).toBeTruthy();

  await act(async () => {
    deployBtn.click();
  });
  await flushUi();

  // Must NOT fire false-success "Deployed and copied share link" toast when clipboard write failed.
  expect(notifications.map(n => n.message)).not.toContain('Deployed and copied share link');
  expect(notifications.map(n => n.message)).toContain('Published — click Copy share link');

  // Telemetry must accurately report copied: false on publish when clipboard rejected.
  const publishReport = reportedEvents.find(e => e.event === 'web_publish_result' && e.properties.action === 'publish');
  expect(publishReport).toBeTruthy();
  expect(publishReport?.properties.outcome).toBe('success');
  expect(publishReport?.properties.copied).toBe(false);

  // Confirmation banner explicitly guides the user to copy; primary button shows Copy share link (not copied).
  const confirmBanner = popover.querySelector('.om-web-publish-confirm') as HTMLElement;
  expect(confirmBanner).toBeTruthy();
  expect(confirmBanner.getAttribute('data-state')).toBe('ready_to_copy');
  expect(confirmBanner.textContent).toContain('Published! Click below to copy your share link.');

  const copyBtn = Array.from(popover.querySelectorAll('button')).find(b =>
    b.textContent?.includes('Copy share link'),
  ) as HTMLButtonElement;
  expect(copyBtn).toBeTruthy();
  expect(copyBtn.hasAttribute('data-primary')).toBe(true);
  expect(popover.textContent).not.toContain('Share link copied');

  // Share on X link is present with prefilled playable URL and #OpenGame hashtag, and stays borderless (no .om-button).
  const shareOnXLink = popover.querySelector('a.om-web-publish-x-link') as HTMLAnchorElement;
  expect(shareOnXLink).toBeTruthy();
  expect(shareOnXLink.classList.contains('om-button')).toBe(false);
  expect(shareOnXLink.textContent).toContain('Share on X');
  const xIntent = new URL(shareOnXLink.href);
  expect(xIntent.origin + xIntent.pathname).toBe('https://x.com/intent/tweet');
  expect(xIntent.searchParams.get('url')).toBe(shareUrl);
  expect(xIntent.searchParams.get('text')).toContain('#OpenGame');
  expect(xIntent.searchParams.get('text')).toContain('Neon Dash');

  // Real click on primary Copy share link button invokes clipboard API and reports copied: true.
  await act(async () => {
    copyBtn.click();
  });
  await flushUi();

  expect(writeText).toHaveBeenCalledTimes(2);
  expect(writeText).toHaveBeenNthCalledWith(2, expect.stringContaining(shareUrl));
  expect(copyBtn.textContent).toContain('Share link copied');
  expect(confirmBanner.getAttribute('data-state')).toBe('copied');
  expect(notifications.map(n => n.message)).toContain('Share link copied');

  const copyReport = reportedEvents.find(e => e.event === 'web_publish_result' && e.properties.action === 'copy_link');
  expect(copyReport).toBeTruthy();
  expect(copyReport?.properties.outcome).toBe('success');
  expect(copyReport?.properties.copied).toBe(true);
});

it('reports copy_link failure with copied: false and error toast when manual clipboard write fails', async () => {
  const shareUrl = 'https://open-design.app/artifact/p1/s1?kind=game&product=opengame&od_entry_source=opengame_share_play';
  const pub = {
    schemaVersion: 1 as const,
    targetKind: 'game' as const,
    targetId: 'g-fail-copy',
    cloudProjectId: 'p1',
    projectId: 'g-fail-copy',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'Blocked Clip',
    workspaceId: 'ws_1',
    ownerMemberId: 'm_1',
    resourceId: 'res_1',
    sourceFileId: 'sf_1',
    sourceKey: 'sk_1',
    slug: 's1',
    version: 1,
    versionId: 'v1',
    status: 'published' as const,
    url: shareUrl,
    publishedAt: 1700000000000,
    updatedAt: 1700000000000,
    fileCount: 1,
    totalBytes: 512,
    contentFingerprint: 'fp-1',
    sourceRevision: '1',
  };

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({ state: 'signed-in', user: { id: 'u1', email: 'maker@example.com' }, consoleUrl: 'https://open-design.app' });
    }
    if (url.includes('/motion-api/web-publish/game/g-fail-copy')) {
      return jsonResponse({
        targetKind: 'game',
        targetId: 'g-fail-copy',
        projectId: 'g-fail-copy',
        title: 'Blocked Clip',
        accountSignedIn: true,
        accountState: 'signed-in',
        freshness: 'fresh',
        fileCount: 1,
        totalBytes: 512,
        publications: [pub],
        deployments: [pub],
        active: pub,
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));

  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError')) },
  });

  const notifications: Array<{ message: string; variant?: 'info' | 'error' }> = [];
  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover
          targetKind="game"
          targetId="g-fail-copy"
          title="Blocked Clip"
          onNotify={(message, variant) => notifications.push({ message, variant })}
        />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  const copyBtn = Array.from(popover.querySelectorAll('button')).find(b =>
    b.textContent?.includes('Copy share link'),
  ) as HTMLButtonElement;
  expect(copyBtn).toBeTruthy();

  await act(async () => {
    copyBtn.click();
  });
  await flushUi();

  expect(copyBtn.textContent).not.toContain('Share link copied');
  expect(notifications).toContainEqual({ message: 'Could not copy share link', variant: 'error' });

  const copyReport = reportedEvents.find(e => e.event === 'web_publish_result' && e.properties.action === 'copy_link');
  expect(copyReport?.properties.outcome).toBe('failure');
  expect(copyReport?.properties.copied).toBe(false);

  // Verify Share on X helper builds valid intent URL even without a title.
  const fallbackX = new URL(buildShareOnXUrl(shareUrl, { targetKind: 'game' }));
  expect(fallbackX.searchParams.get('url')).toBe(shareUrl);
  expect(fallbackX.searchParams.get('text')).toContain('#OpenGame');
});

it('displays cached share stats and performs stale-while-revalidate remote refresh once on open', async () => {
  const shareUrl = 'https://open-design.app/artifact/33333333-3333-5333-8333-333333333333/cccccccc-cccc-4ccc-8ccc-cccccccccccc?kind=game';
  const basePub = {
    schemaVersion: 1,
    targetKind: 'game',
    targetId: 'g-stats',
    cloudProjectId: '33333333-3333-5333-8333-333333333333',
    projectId: 'g-stats',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'Sky Runner',
    workspaceId: 'ws_1',
    workspaceName: 'Maker Personal',
    ownerMemberId: 'm_1',
    resourceId: 'res_1',
    sourceFileId: 'sf_1',
    sourceKey: 'sk_1',
    slug: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    version: 2,
    versionId: 'v2',
    status: 'published',
    url: shareUrl,
    publishedAt: 1700000000000,
    updatedAt: 1700000000000,
    fileCount: 2,
    totalBytes: 1024,
    contentFingerprint: 'fp-stats',
    sourceRevision: '2',
  };
  let remoteRefreshCalls = 0;

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({
        state: 'signed-in',
        user: { id: 'u1', email: 'maker@example.com' },
        consoleUrl: 'https://open-design.app',
      });
    }
    if (url.includes('/motion-api/web-publish/game/g-stats')) {
      const isRefresh = url.includes('refresh=1');
      if (isRefresh) remoteRefreshCalls += 1;
      const pub = isRefresh
        ? {
            ...basePub,
            stats: {
              plays: 128,
              uniquePlayers: 42,
              last7dPlays: 65,
              last7dUniquePlayers: 24,
              avgDurationSec: 135,
              mobileRatio: 0.68,
              errorCount: 2,
              lastPlayedAt: 1764484800000,
              updatedAt: 1764485100000,
            },
            statsFetchedAt: Date.now(),
          }
        : basePub;
      return jsonResponse({
        targetKind: 'game',
        targetId: 'g-stats',
        projectId: 'g-stats',
        title: 'Sky Runner',
        accountSignedIn: true,
        accountState: 'signed-in',
        freshness: 'fresh',
        fileCount: 2,
        totalBytes: 1024,
        publications: [pub],
        deployments: [pub],
        active: pub,
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover targetKind="game" targetId="g-stats" title="Sky Runner" />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi(10);

  expect(remoteRefreshCalls).toBe(1);
  const statsStrip = document.body.querySelector('[data-testid="web-publish-stats"]') as HTMLElement;
  expect(statsStrip).toBeTruthy();
  expect(statsStrip.textContent).toContain('42 players · 128 plays');
  expect(statsStrip.textContent).toContain('avg 2m 15s');
  const errBadge = document.body.querySelector('[data-testid="web-publish-stats-errors"]') as HTMLElement;
  expect(errBadge).toBeTruthy();
  expect(errBadge.textContent).toContain('2 errors');
  const triggerCount = container!.querySelector('[data-testid="web-publish-trigger-count"]') as HTMLElement;
  expect(triggerCount).toBeTruthy();
  expect(triggerCount.textContent).toContain('128');
});

it.each([
  { targetKind: 'game', plays: 0 },
  { targetKind: 'motion', plays: 0 },
  { targetKind: 'motion', plays: 3 },
  { targetKind: 'design', plays: 0 },
  { targetKind: 'design', plays: 5 },
] as const)('shows the play stats empty state only for game links ($targetKind, $plays plays)', async ({ targetKind, plays }) => {
  const shareUrl = 'https://open-design.app/artifact/44444444-4444-5444-8444-444444444444/dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const zeroPub = {
    schemaVersion: 1,
    targetKind,
    targetId: 'g-zero',
    cloudProjectId: '44444444-4444-5444-8444-444444444444',
    projectId: 'g-zero',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'Fresh Arena',
    workspaceId: 'ws_1',
    workspaceName: 'Maker Personal',
    ownerMemberId: 'm_1',
    resourceId: 'res_1',
    sourceFileId: 'sf_1',
    sourceKey: 'sk_1',
    slug: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    version: 1,
    versionId: 'v1',
    status: 'published',
    url: shareUrl,
    publishedAt: 1700000000000,
    updatedAt: 1700000000000,
    fileCount: 2,
    totalBytes: 1024,
    contentFingerprint: 'fp-zero',
    sourceRevision: '1',
    stats: {
      plays,
      uniquePlayers: 0,
      last7dPlays: 0,
      last7dUniquePlayers: 0,
      avgDurationSec: null,
      mobileRatio: null,
      errorCount: 0,
      lastPlayedAt: null,
      updatedAt: null,
    },
    statsFetchedAt: Date.now(),
  };

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({ state: 'signed-in', user: { id: 'u1', email: 'maker@example.com' }, consoleUrl: 'https://open-design.app' });
    }
    if (url.includes(`/motion-api/web-publish/${targetKind}/g-zero`)) {
      return jsonResponse({
        targetKind,
        targetId: 'g-zero',
        projectId: 'g-zero',
        title: 'Fresh Arena',
        accountSignedIn: true,
        accountState: 'signed-in',
        freshness: 'fresh',
        fileCount: 2,
        totalBytes: 1024,
        publications: [zeroPub],
        deployments: [zeroPub],
        active: zeroPub,
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover targetKind={targetKind} targetId="g-zero" title="Fresh Arena" />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi();

  const popover = document.querySelector('.om-web-publish-popover');
  expect(popover?.textContent).toContain('Copy share link');
  expect(popover?.textContent?.includes('Share your link to invite players')).toBe(targetKind === 'game');
  expect(popover?.querySelector('[data-testid="web-publish-stats"]')).toBeNull();
  expect(trigger.querySelector('[data-testid="web-publish-trigger-count"]')).toBeNull();
});

it('shows the share-invitation strip when stats are missing and surfaces manual refresh failure while preserving cached stats', async () => {
  const shareUrl = 'https://open-design.app/artifact/55555555-5555-5555-8555-555555555555/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee?kind=game';
  const missingStatsPub = {
    schemaVersion: 1,
    targetKind: 'game',
    targetId: 'g-unavail',
    cloudProjectId: '55555555-5555-5555-8555-555555555555',
    projectId: 'g-unavail',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'No Stats Link',
    workspaceId: 'ws_1',
    workspaceName: 'Maker Personal',
    ownerMemberId: 'm_1',
    resourceId: 'res_1',
    sourceFileId: 'sf_1',
    sourceKey: 'sk_1',
    slug: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    version: 1,
    versionId: 'v1',
    status: 'published',
    url: shareUrl,
    publishedAt: 1700000000000,
    updatedAt: 1700000000000,
    fileCount: 2,
    totalBytes: 1024,
    contentFingerprint: 'fp-unavail',
    sourceRevision: '1',
  };

  const onNotify = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({ state: 'signed-in', user: { id: 'u1', email: 'maker@example.com' }, consoleUrl: 'https://open-design.app' });
    }
    if (url.includes('/motion-api/web-publish/game/g-unavail')) {
      const isRefresh = url.includes('refresh=1');
      return jsonResponse({
        targetKind: 'game',
        targetId: 'g-unavail',
        projectId: 'g-unavail',
        title: 'No Stats Link',
        accountSignedIn: true,
        accountState: 'signed-in',
        freshness: 'fresh',
        fileCount: 2,
        totalBytes: 1024,
        publications: [missingStatsPub],
        deployments: [missingStatsPub],
        active: missingStatsPub,
        ...(isRefresh ? { refreshFailed: true, refreshError: 'upstream timeout' } : {}),
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover targetKind="game" targetId="g-unavail" title="No Stats Link" onNotify={onNotify} />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi(10);

  const emptyHook = document.body.querySelector('[data-testid="web-publish-stats-empty"]') as HTMLElement;
  expect(emptyHook).toBeTruthy();
  expect(emptyHook.textContent).toContain('Share your link to invite players');

  const refreshBtn = document.body.querySelector('button[aria-label="Refresh status"]') as HTMLButtonElement;
  await act(async () => {
    refreshBtn.click();
  });
  await flushUi(6);

  expect(document.body.querySelector('.om-web-publish-error')).toBeNull();
  expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('Could not refresh play stats'), 'error');
});

it('normalizes web_publish_result account attribution consistently and falls back to status state in lazy popovers', async () => {
  expect(publishAccountAttribution('signed-in')).toEqual({ account_state: 'signed_in', is_guest: false });
  expect(publishAccountAttribution('signed-out')).toEqual({ account_state: 'signed_out', is_guest: true });
  expect(publishAccountAttribution('authorizing')).toEqual({ account_state: 'authorizing', is_guest: false });
  expect(publishAccountAttribution('reauth-required')).toEqual({ account_state: 'reauth_required', is_guest: true });
  expect(publishAccountAttribution('unavailable')).toEqual({ account_state: 'unknown' });
  expect(publishAccountAttribution(undefined)).toEqual({ account_state: 'unknown' });

  const shareUrl = 'https://open-design.app/artifact/66666666-6666-5666-8666-666666666666/ffffffff-ffff-4fff-8fff-ffffffffffff?kind=game';
  const activePub = {
    schemaVersion: 1,
    targetKind: 'game',
    targetId: 'g-lazy',
    cloudProjectId: '66666666-6666-5666-8666-666666666666',
    projectId: 'g-lazy',
    filePath: 'index.html',
    entryPath: 'index.html',
    name: 'Lazy Popover Game',
    workspaceId: 'ws_1',
    workspaceName: 'Maker Personal',
    ownerMemberId: 'm_1',
    resourceId: 'res_1',
    sourceFileId: 'sf_1',
    sourceKey: 'sk_1',
    slug: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    version: 1,
    versionId: 'v1',
    status: 'published',
    url: shareUrl,
    publishedAt: 1700000000000,
    updatedAt: 1700000000000,
    statsFetchedAt: Date.now(),
    fileCount: 2,
    totalBytes: 1024,
    contentFingerprint: 'fp-lazy',
    sourceRevision: '1',
  };

  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/motion-api/settings/account')) {
      // Simulate account summary still in flight while publish status has already resolved.
      return new Promise<Response>(() => {});
    }
    if (url.includes('/motion-api/web-publish/game/g-lazy')) {
      return Promise.resolve(jsonResponse({
        targetKind: 'game',
        targetId: 'g-lazy',
        projectId: 'g-lazy',
        title: 'Lazy Popover Game',
        accountSignedIn: true,
        accountState: 'signed-in',
        freshness: 'fresh',
        fileCount: 2,
        totalBytes: 1024,
        publications: [activePub],
        deployments: [activePub],
        active: activePub,
      }));
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));

  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover targetKind="game" targetId="g-lazy" title="Lazy Popover Game" lazy />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  await act(async () => {
    trigger.click();
  });
  await flushUi(8);

  const copyBtn = Array.from(document.body.querySelectorAll('.om-web-publish-popover button')).find(b =>
    b.textContent?.includes('Copy share link'),
  ) as HTMLButtonElement;
  expect(copyBtn).toBeTruthy();

  await act(async () => {
    copyBtn.click();
  });
  await flushUi();

  const copyReport = reportedEvents.find(e => e.event === 'web_publish_result' && e.properties.action === 'copy_link');
  expect(copyReport?.properties).toMatchObject({ outcome: 'success', copied: true, account_state: 'signed_in', is_guest: false });
});

it.each([
  { targetKind: 'game', targetId: 'g-auth-v2', publishHookId: 'game_publish_signin', expectedStudio: 'game', expectedWorkType: 'game' },
  { targetKind: 'motion', targetId: 'm-auth-v2', publishHookId: 'cloud_share_signin', expectedStudio: 'motion', expectedWorkType: 'motion' },
  { targetKind: 'design', targetId: 'd-auth-v2', publishHookId: 'cloud_share_signin', expectedStudio: 'design', expectedWorkType: 'design' },
] as const)('normalizes publishHookId consistently across v2 element_viewed, element_clicked, and AMR login handoff ($targetKind)', async ({
  targetKind,
  targetId,
  publishHookId,
  expectedStudio,
  expectedWorkType,
}) => {
  setCachedCloudDisklessMode(true);
  resetTrackingV2ForTests();
  const capturedV2: Array<Record<string, unknown>> = [];
  const assignedUrls: string[] = [];

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/motion-api/tracking')) {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { events?: Array<Record<string, unknown>> };
      capturedV2.push(...(parsed.events ?? []));
      return jsonResponse({ ok: true });
    }
    if (url.includes(`/motion-api/web-publish/${targetKind}/${targetId}`)) {
      return jsonResponse({ code: 'AUTH_REQUIRED', error: 'Sign in required' }, 401);
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));

  const originalLocation = window.location;
  const assignSpy = vi.fn((url: string) => {
    assignedUrls.push(url);
  });
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, assign: assignSpy },
  });

  try {
    configureTrackingV2(
      buildBrowserTrackingRuntimeConfig({
        posthogEnabled: true,
        allowlistEnabled: true,
        protocol: 'v2',
        env: 'test',
        surface: 'cloud_web',
        appVersion: '2.0.0',
        appCommit: '1234567',
        testRunId: '55555555-5555-4555-8555-555555555555',
      }),
    );

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <WebPublishPopover targetKind={targetKind} targetId={targetId} title="Hosted Work" autoOpen />
        </I18nProvider>,
      );
    });
    await flushUi(8);

    const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
    expect(popover).toBeTruthy();
    const signInBtn = Array.from(popover.querySelectorAll('button')).find(b =>
      b.textContent?.includes('Sign in with OpenDesign'),
    ) as HTMLButtonElement;
    expect(signInBtn).toBeTruthy();

    await act(async () => {
      signInBtn.click();
    });
    await flushUi();
    await flushTrackingV2();

    const expectedHookId = normalizeHookId(publishHookId) ?? 'other_hook';
    const views = capturedV2.filter(e => e.event_name === 'element_viewed');
    const clicks = capturedV2.filter(e => e.event_name === 'element_clicked');
    expect(views).toHaveLength(1);
    expect(clicks).toHaveLength(1);
    expect(assignedUrls).toHaveLength(1);

    const viewProps = views[0]!.properties as Record<string, unknown>;
    const clickProps = clicks[0]!.properties as Record<string, unknown>;
    const handoffUrl = new URL(assignedUrls[0]!, 'https://app.open-design.ai');

    expect(viewProps).toMatchObject({
      page: 'studio',
      area: 'publish_popover',
      element: 'gate',
      hook_id: expectedHookId,
      work_id: targetId,
    });
    expect(clickProps).toMatchObject({
      page: 'studio',
      area: 'publish_popover',
      element: 'sign_in',
      hook_id: expectedHookId,
      entry_id: viewProps.entry_id,
      work_id: targetId,
    });
    expect(handoffUrl.pathname).toBe('/auth/login');
    expect(handoffUrl.searchParams.get('surface')).toBe('cloud_web');
    expect(handoffUrl.searchParams.get('hook_id')).toBe(expectedHookId);
    expect(handoffUrl.searchParams.get('entry_id')).toBe(String(viewProps.entry_id));
    expect(handoffUrl.searchParams.get('studio')).toBe(expectedStudio);
    expect(handoffUrl.searchParams.get('work_type')).toBe(expectedWorkType);
  } finally {
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    resetTrackingV2ForTests();
  }
});

it('pairs v2 element_viewed, element_clicked, and local account login entry_id and strips invalid work_id', async () => {
  setCachedCloudDisklessMode(false);
  resetTrackingV2ForTests();
  const capturedV2: Array<Record<string, unknown>> = [];
  let loginPayload: Record<string, unknown> | null = null;
  const malformedTargetId = 'invalid work id with spaces';

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.endsWith('/motion-api/tracking')) {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { events?: Array<Record<string, unknown>> };
      capturedV2.push(...(parsed.events ?? []));
      return jsonResponse({ ok: true });
    }
    if (url.endsWith('/motion-api/settings/account')) {
      return jsonResponse({ state: 'signed-out', consoleUrl: 'https://open-design.app' });
    }
    if (url.endsWith('/motion-api/settings/account/login') && method === 'POST') {
      loginPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return jsonResponse({ state: 'authorizing', consoleUrl: 'https://open-design.app' });
    }
    if (url.includes('/motion-api/web-publish/design/')) {
      return jsonResponse({
        targetKind: 'design',
        targetId: malformedTargetId,
        projectId: malformedTargetId,
        title: 'Local Design',
        accountSignedIn: false,
        accountState: 'signed-out',
        freshness: 'unknown',
        fileCount: 2,
        totalBytes: 512,
        publications: [],
        deployments: [],
        active: null,
      });
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  }));

  try {
    configureTrackingV2(
      buildBrowserTrackingRuntimeConfig({
        posthogEnabled: true,
        allowlistEnabled: true,
        protocol: 'v2',
        env: 'test',
        surface: 'cloud_web',
        appVersion: '2.0.0',
        appCommit: '1234567',
        testRunId: '55555555-5555-4555-8555-555555555555',
      }),
    );

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <WebPublishPopover targetKind="design" targetId={malformedTargetId} title="Local Design" autoOpen />
        </I18nProvider>,
      );
    });
    await flushUi(8);

    const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
    expect(popover).toBeTruthy();
    const signInBtn = Array.from(popover.querySelectorAll('button')).find(b =>
      b.textContent?.includes('Sign in with OpenDesign'),
    ) as HTMLButtonElement;
    expect(signInBtn).toBeTruthy();

    await act(async () => {
      signInBtn.click();
    });
    await flushUi();
    await flushTrackingV2();

    const views = capturedV2.filter(e => e.event_name === 'element_viewed');
    const clicks = capturedV2.filter(e => e.event_name === 'element_clicked');
    expect(views).toHaveLength(1);
    expect(clicks).toHaveLength(1);

    const viewProps = views[0]!.properties as Record<string, unknown>;
    const clickProps = clicks[0]!.properties as Record<string, unknown>;
    expect(viewProps).toMatchObject({
      page: 'studio',
      area: 'publish_popover',
      element: 'gate',
      hook_id: 'other_hook',
    });
    expect(viewProps.work_id).toBeUndefined();
    expect(clickProps).toMatchObject({
      page: 'studio',
      area: 'publish_popover',
      element: 'sign_in',
      hook_id: 'other_hook',
      entry_id: viewProps.entry_id,
    });
    expect(clickProps.work_id).toBeUndefined();
    expect(loginPayload).toMatchObject({
      hookId: 'cloud_share_signin',
      entryId: viewProps.entry_id,
    });
  } finally {
    resetTrackingV2ForTests();
  }
});

it('hides play stats strip, trigger count pill, and background refresh in cloud mode while keeping the live dot', async () => {
  setCachedCloudDisklessMode(true);
  const shareUrl = 'https://apps.open-design.ai/share/game/cloud-live-slug/index.html';
  const onNotify = vi.fn();
  const statusUrls: string[] = [];

  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/motion-api/web-publish/game/g-cloud-hide')) {
      statusUrls.push(url);
      const isRefresh = url.includes('refresh=1');
      return jsonResponse({
        targetKind: 'game',
        targetId: 'g-cloud-hide',
        projectId: 'g-cloud-hide',
        title: 'Cloud Arena',
        accountSignedIn: true,
        accountState: 'signed-in',
        freshness: 'current',
        fileCount: 2,
        totalBytes: 1024,
        refreshFailed: isRefresh,
        publications: [{
          schemaVersion: 1,
          targetKind: 'game',
          targetId: 'g-cloud-hide',
          cloudProjectId: 'cp-cloud',
          projectId: 'g-cloud-hide',
          filePath: 'index.html',
          entryPath: 'index.html',
          name: 'Cloud Arena',
          workspaceId: 'ws-1',
          ownerMemberId: 'm-1',
          resourceId: 'res-1',
          sourceFileId: 'sf-1',
          sourceKey: 'sk-1',
          slug: 'cloud-live-slug',
          version: 1,
          versionId: 'v1',
          status: 'published',
          url: shareUrl,
          publishedAt: 1700000000000,
          updatedAt: 1700000000000,
          fileCount: 2,
          totalBytes: 1024,
          sourceRevision: '1',
          stats: {
            plays: 55,
            uniquePlayers: 21,
            last7dPlays: 14,
            last7dUniquePlayers: 9,
            avgDurationSec: 120,
            mobileRatio: 0.5,
            errorCount: 0,
            lastPlayedAt: null,
            updatedAt: null,
          },
        }],
        deployments: [],
        active: {
          schemaVersion: 1,
          targetKind: 'game',
          targetId: 'g-cloud-hide',
          cloudProjectId: 'cp-cloud',
          projectId: 'g-cloud-hide',
          filePath: 'index.html',
          entryPath: 'index.html',
          name: 'Cloud Arena',
          workspaceId: 'ws-1',
          ownerMemberId: 'm-1',
          resourceId: 'res-1',
          sourceFileId: 'sf-1',
          sourceKey: 'sk-1',
          slug: 'cloud-live-slug',
          version: 1,
          versionId: 'v1',
          status: 'published',
          url: shareUrl,
          publishedAt: 1700000000000,
          updatedAt: 1700000000000,
          fileCount: 2,
          totalBytes: 1024,
          sourceRevision: '1',
          stats: {
            plays: 55,
            uniquePlayers: 21,
            last7dPlays: 14,
            last7dUniquePlayers: 9,
            avgDurationSec: 120,
            mobileRatio: 0.5,
            errorCount: 0,
            lastPlayedAt: null,
            updatedAt: null,
          },
        },
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }));

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="en">
        <WebPublishPopover
          targetKind="game"
          targetId="g-cloud-hide"
          title="Cloud Arena"
          triggerPlaysCount={55}
          onNotify={onNotify}
        />
      </I18nProvider>,
    );
  });
  await flushUi();

  const trigger = container!.querySelector('button.om-web-publish-trigger') as HTMLButtonElement;
  expect(trigger.querySelector('[data-testid="web-publish-trigger-count"]')).toBeNull();
  expect(trigger.querySelector('.om-web-publish-dot')).toBeTruthy();

  await act(async () => {
    trigger.click();
  });
  await flushUi(6);

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  expect(popover).toBeTruthy();
  expect(popover.textContent).toContain('Copy share link');
  expect(popover.querySelector('[data-testid="web-publish-stats"]')).toBeNull();
  expect(popover.querySelector('[data-testid="web-publish-stats-empty"]')).toBeNull();
  expect(popover.textContent).not.toContain('Share your link to invite players');
  expect(trigger.querySelector('[data-testid="web-publish-trigger-count"]')).toBeNull();
  expect(trigger.querySelector('.om-web-publish-dot')).toBeTruthy();
  expect(statusUrls).toHaveLength(1);
  expect(statusUrls.some(url => url.includes('refresh=1'))).toBe(false);

  const refreshBtn = popover.querySelector('button[aria-label="Refresh status"]') as HTMLButtonElement;
  await act(async () => {
    refreshBtn.click();
  });
  await flushUi(4);

  expect(onNotify).toHaveBeenCalledWith('Could not check share status', 'error');
});

it('renders localized Chinese error instead of raw English when share status returns 403 FORBIDDEN (OPEND-8964)', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/motion-api/web-publish/motion/team-reel')) {
      return Response.json(
        { error: { code: 'FORBIDDEN', message: 'Only the project owner can manage this preview.' } },
        { status: 403 },
      );
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });

  await act(async () => {
    root!.render(
      <I18nProvider initialLocale="zh-CN">
        <WebPublishPopover
          targetKind="motion"
          targetId="team-reel"
          title="Team Motion Reel"
          autoOpen
        />
      </I18nProvider>,
    );
  });
  await flushUi(6);

  const popover = document.body.querySelector('.om-web-publish-popover') as HTMLElement;
  expect(popover).toBeTruthy();
  expect(popover.textContent).toContain('仅项目创建者或团队管理员可管理此作品的分享。');
  expect(popover.textContent).not.toContain('Only the project owner can manage this preview.');
});
