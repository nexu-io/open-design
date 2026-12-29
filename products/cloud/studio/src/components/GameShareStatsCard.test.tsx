// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebPublishStatusResponse } from '../../../shared/web-publish';
import { validProperties } from '../../../tracking/core.ts';
import { studioEvents } from '../../../tracking/events.ts';
import { I18nProvider } from '../i18n/I18n';
import { GameShareStatsCard } from './GameShareStatsCard';

const sentEvents: Array<{ event: string; properties: Record<string, unknown> }> = [];
vi.mock('../motion/reporting', async importOriginal => {
  const actual = await importOriginal<typeof import('../motion/reporting')>();
  return {
    ...actual,
    send: vi.fn((event: string, properties: Record<string, unknown>) => {
      sentEvents.push({ event, properties });
    }),
  };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function flushUi(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await Promise.resolve();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  }
}

function makeStatus(overrides: Partial<WebPublishStatusResponse> = {}): WebPublishStatusResponse {
  return {
    targetKind: 'game',
    targetId: 'g-card',
    projectId: 'g-card',
    title: 'Neon Runner',
    accountSignedIn: true,
    accountState: 'signed-in',
    freshness: 'fresh',
    fileCount: 3,
    totalBytes: 2048,
    bundledAssetCount: 1,
    entryPath: 'index.html',
    publications: [],
    deployments: [],
    active: null,
    ...overrides,
  };
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  sentEvents.length = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
  }
  container?.remove();
  container = null;
  root = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GameShareStatsCard', () => {
  it('shows publish-and-track hook when unpublished and triggers onOpenShare', async () => {
    const onOpenShare = vi.fn();
    const onStatusChange = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(makeStatus())));

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <GameShareStatsCard
            gameId="g-card"
            gameTitle="Neon Runner"
            status={null}
            onStatusChange={onStatusChange}
            onOpenShare={onOpenShare}
          />
        </I18nProvider>,
      );
    });
    await flushUi();

    const card = container!.querySelector('[data-testid="game-share-stats-card"]') as HTMLElement;
    expect(card).toBeTruthy();
    expect(card.getAttribute('data-state')).toBe('unpublished');
    expect(card.textContent).toContain('Publish & track');

    const cta = card.querySelector('button.om-game-share-card-cta') as HTMLButtonElement;
    await act(async () => {
      cta.click();
    });
    expect(onOpenShare).toHaveBeenCalledTimes(1);
  });

  it('shows zero-player waiting hook when published with 0 plays', async () => {
    const shareUrl = 'https://open-design.app/artifact/p1/s1?kind=game';
    const waitingStatus = makeStatus({
      active: {
        schemaVersion: 1,
        targetKind: 'game',
        targetId: 'g-card',
        cloudProjectId: 'p1',
        projectId: 'g-card',
        filePath: 'index.html',
        entryPath: 'index.html',
        name: 'Neon Runner',
        workspaceId: 'ws_1',
        ownerMemberId: 'm_1',
        resourceId: 'res_1',
        sourceFileId: 'sf_1',
        sourceKey: 'sk_1',
        slug: 's1',
        version: 1,
        versionId: 'v1',
        status: 'published',
        url: shareUrl,
        publishedAt: 1700000000000,
        updatedAt: 1700000000000,
        fileCount: 3,
        totalBytes: 2048,
        contentFingerprint: 'fp-1',
        sourceRevision: '1',
        stats: {
          plays: 0,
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
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(waitingStatus)));

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <GameShareStatsCard
            gameId="g-card"
            gameTitle="Neon Runner"
            status={waitingStatus}
            onStatusChange={vi.fn()}
            onOpenShare={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flushUi();

    const card = container!.querySelector('[data-testid="game-share-stats-card"]') as HTMLElement;
    expect(card.getAttribute('data-state')).toBe('waiting');
    expect(card.textContent).toContain('Live · Ready to share');
    expect(card.textContent).toContain('Share on X');
  });

  it('renders 2x2 KPI dashboard, error alert, and triggers live remote refresh', async () => {
    const shareUrl = 'https://open-design.app/artifact/p1/s1?kind=game';
    const activeStatus = makeStatus({
      active: {
        schemaVersion: 1,
        targetKind: 'game',
        targetId: 'g-card',
        cloudProjectId: 'p1',
        projectId: 'g-card',
        filePath: 'index.html',
        entryPath: 'index.html',
        name: 'Neon Runner',
        workspaceId: 'ws_1',
        ownerMemberId: 'm_1',
        resourceId: 'res_1',
        sourceFileId: 'sf_1',
        sourceKey: 'sk_1',
        slug: 's1',
        version: 1,
        versionId: 'v1',
        status: 'published',
        url: shareUrl,
        publishedAt: 1700000000000,
        updatedAt: 1700000000000,
        fileCount: 3,
        totalBytes: 2048,
        contentFingerprint: 'fp-1',
        sourceRevision: '1',
        stats: {
          plays: 27,
          uniquePlayers: 11,
          last7dPlays: 16,
          last7dUniquePlayers: 8,
          avgDurationSec: 95,
          mobileRatio: 0.64,
          errorCount: 2,
          lastPlayedAt: 1764484800000,
          updatedAt: 1764485100000,
        },
        statsFetchedAt: Date.now(),
      },
    });
    let refreshRequests = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('refresh=1')) refreshRequests += 1;
      return jsonResponse(activeStatus);
    }));

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <GameShareStatsCard
            gameId="g-card"
            gameTitle="Neon Runner"
            status={activeStatus}
            onStatusChange={vi.fn()}
            onOpenShare={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flushUi();

    const card = container!.querySelector('[data-testid="game-share-stats-card"]') as HTMLElement;
    expect(card.getAttribute('data-state')).toBe('active');
    expect(card.querySelector('[data-testid="game-share-kpi-players"]')?.textContent).toContain('11');
    expect(card.querySelector('[data-testid="game-share-kpi-plays"]')?.textContent).toContain('27');
    expect(card.querySelector('[data-testid="game-share-kpi-duration"]')?.textContent).toContain('1m 35s');
    expect(card.querySelector('[data-testid="game-share-kpi-mobile"]')?.textContent).toContain('64%');
    expect(card.querySelector('[data-testid="game-share-card-errors"]')?.textContent).toContain('2 load errors detected');

    const refreshBtn = card.querySelector('button[aria-label="Refresh status"]') as HTMLButtonElement;
    await act(async () => {
      refreshBtn.click();
    });
    await flushUi();
    expect(refreshRequests).toBe(1);
  });

  it('shows the share-invitation state when published link omits stats, and surfaces manual refresh failure while keeping last known KPIs', async () => {
    const shareUrl = 'https://open-design.app/artifact/p1/s1?kind=game';
    const missingStatsStatus = makeStatus({
      active: {
        schemaVersion: 1,
        targetKind: 'game',
        targetId: 'g-missing',
        cloudProjectId: 'p1',
        projectId: 'g-missing',
        filePath: 'index.html',
        entryPath: 'index.html',
        name: 'No Stats Yet',
        workspaceId: 'ws_1',
        ownerMemberId: 'm_1',
        resourceId: 'res_1',
        sourceFileId: 'sf_1',
        sourceKey: 'sk_1',
        slug: 's1',
        version: 1,
        versionId: 'v1',
        status: 'published',
        url: shareUrl,
        publishedAt: 1700000000000,
        updatedAt: 1700000000000,
        fileCount: 3,
        totalBytes: 2048,
        contentFingerprint: 'fp-1',
        sourceRevision: '1',
      },
    });
    const onNotify = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('refresh=1')) {
        return jsonResponse({ ...missingStatsStatus, refreshFailed: true, refreshError: 'timeout' });
      }
      return jsonResponse(missingStatsStatus);
    }));

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <GameShareStatsCard
            gameId="g-missing"
            gameTitle="No Stats Yet"
            status={missingStatsStatus}
            onStatusChange={vi.fn()}
            onOpenShare={vi.fn()}
            onNotify={onNotify}
          />
        </I18nProvider>,
      );
    });
    await flushUi();

    const card = container!.querySelector('[data-testid="game-share-stats-card"]') as HTMLElement;
    expect(card.getAttribute('data-state')).toBe('waiting');
    expect(card.textContent).toContain('Live · Ready to share');
    expect(card.textContent).toContain('Your game is live — share it and invite people to play!');

    // Manual refresh failure surfaces feedback via floating toast without inserting an in-flow alert.
    const refreshBtn = card.querySelector('button[aria-label="Refresh status"]') as HTMLButtonElement;
    await act(async () => {
      refreshBtn.click();
    });
    await flushUi();
    expect(card.querySelector('[data-testid="game-share-card-refresh-error"]')).toBeNull();
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('Could not refresh play stats'), 'error');

    // Active stats card keeps last known figures visible when manual refresh fails.
    const cachedActive = makeStatus({
      active: {
        ...missingStatsStatus.active!,
        stats: {
          plays: 128,
          uniquePlayers: 64,
          last7dPlays: 49,
          last7dUniquePlayers: 26,
          avgDurationSec: 135,
          mobileRatio: 0.68,
          errorCount: 0,
          lastPlayedAt: 1764484800000,
          updatedAt: 1764485100000,
        },
        statsFetchedAt: Date.now(),
      },
    });
    onNotify.mockClear();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('refresh=1')) {
        return jsonResponse({ ...cachedActive, refreshFailed: true, refreshError: 'upstream timeout' });
      }
      return jsonResponse(cachedActive);
    }));

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <GameShareStatsCard
            gameId="g-cached"
            gameTitle="Cached Game"
            status={cachedActive}
            onStatusChange={vi.fn()}
            onOpenShare={vi.fn()}
            onNotify={onNotify}
          />
        </I18nProvider>,
      );
    });
    await flushUi();

    const activeCard = container!.querySelector('[data-testid="game-share-stats-card"]') as HTMLElement;
    const activeRefreshBtn = activeCard.querySelector('button[aria-label="Refresh status"]') as HTMLButtonElement;
    await act(async () => {
      activeRefreshBtn.click();
    });
    await flushUi();
    expect(activeCard.querySelector('[data-testid="game-share-kpi-plays"]')?.textContent).toContain('128');
    expect(activeCard.querySelector('[data-testid="game-share-card-refresh-error"]')).toBeNull();
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('Could not refresh play stats'), 'error');
  });

  // Regression for P0-12: share stats cached on disk by older builds miss counters added later.
  // The gateway relays them untouched, so the card must render instead of throwing on `.toLocaleString()`.
  function legacyStatus(stats: unknown): WebPublishStatusResponse {
    return makeStatus({
      active: {
        schemaVersion: 1,
        targetKind: 'game',
        targetId: 'g-card',
        cloudProjectId: 'p1',
        projectId: 'g-card',
        filePath: 'index.html',
        entryPath: 'index.html',
        name: 'Neon Runner',
        workspaceId: 'ws_1',
        ownerMemberId: 'm_1',
        resourceId: 'res_1',
        sourceFileId: 'sf_1',
        sourceKey: 'sk_1',
        slug: 's1',
        version: 1,
        versionId: 'v1',
        status: 'published',
        url: 'https://open-design.app/artifact/p1/s1?kind=game',
        publishedAt: 1700000000000,
        updatedAt: 1700000000000,
        fileCount: 3,
        totalBytes: 2048,
        contentFingerprint: 'fp-1',
        sourceRevision: '1',
        stats: stats as never,
        statsFetchedAt: Date.now(),
      },
    });
  }

  async function renderCard(status: WebPublishStatusResponse) {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(status)));
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <GameShareStatsCard
            gameId="g-card"
            gameTitle="Neon Runner"
            status={status}
            onStatusChange={vi.fn()}
            onOpenShare={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flushUi();
    return container!.querySelector('[data-testid="game-share-stats-card"]') as HTMLElement;
  }

  it('renders the waiting state instead of crashing when a legacy cached record has no play counters', async () => {
    const card = await renderCard(legacyStatus({ views: 12, visitors: 5, updatedAt: 1700000000000 }));
    expect(card).toBeTruthy();
    expect(card.getAttribute('data-state')).toBe('waiting');
    expect(card.textContent).toContain('Copy share link');
  });

  it('renders KPIs with zero fallbacks when a legacy cached record only carries some counters', async () => {
    const card = await renderCard(legacyStatus({ plays: 9, errorCount: null, mobileRatio: 'n/a' }));
    expect(card.getAttribute('data-state')).toBe('active');
    expect(card.querySelector('[data-testid="game-share-kpi-plays"]')?.textContent).toContain('9');
    expect(card.querySelector('[data-testid="game-share-kpi-plays"]')?.textContent).toContain('7d · 0');
    expect(card.querySelector('[data-testid="game-share-kpi-players"]')?.textContent).toContain('0');
    expect(card.querySelector('[data-testid="game-share-kpi-duration"]')?.textContent).toContain('—');
    expect(card.querySelector('[data-testid="game-share-kpi-mobile"]')?.textContent).toContain('—');
    expect(card.querySelector('[data-testid="game-share-card-errors"]')).toBeNull();
  });

  it('emits schema-valid web_publish_result copy_link telemetry when copying the share link', async () => {
    const publishedStatus = makeStatus({
      active: {
        slug: 'neon-runner',
        url: 'https://play.opendesign.app/g/neon-runner',
        status: 'published',
        visibility: 'public',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        statsFetchedAt: Date.now(),
        stats: {
          plays: 12,
          uniquePlayers: 7,
          last7dPlays: 12,
          last7dUniquePlayers: 7,
          avgDurationSec: 45,
          mobileRatio: 0.4,
          errorCount: 0,
          lastPlayedAt: 1764484800000,
          updatedAt: 1764485100000,
        },
      },
    });
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Clipboard blocked'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(publishedStatus)));

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <GameShareStatsCard
            gameId="g-copy"
            gameTitle="Neon Runner"
            status={publishedStatus}
            onStatusChange={vi.fn()}
            onOpenShare={vi.fn()}
          />
        </I18nProvider>,
      );
    });
    await flushUi();

    const copyBtn = container!.querySelector('button[aria-label="Copy share link"]') as HTMLButtonElement;
    expect(copyBtn).toBeTruthy();

    await act(async () => { copyBtn.click(); });
    await flushUi();
    await act(async () => { copyBtn.click(); });
    await flushUi();

    const copyEvents = sentEvents.filter(entry => entry.event === 'web_publish_result');
    expect(copyEvents).toHaveLength(2);
    for (const entry of copyEvents) {
      expect(validProperties(studioEvents, 'web_publish_result', entry.properties)).toBe(true);
    }
    expect(copyEvents[0]!.properties).toMatchObject({
      publish_target: 'game',
      action: 'copy_link',
      outcome: 'success',
      copied: true,
      account_state: 'signed_in',
      is_guest: false,
    });
    expect(copyEvents[1]!.properties).toMatchObject({
      publish_target: 'game',
      action: 'copy_link',
      outcome: 'failure',
      copied: false,
      account_state: 'signed_in',
      is_guest: false,
    });
  });
});
