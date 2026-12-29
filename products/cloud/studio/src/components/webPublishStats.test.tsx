// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebPublicationRecord, WebPublishStats, WebPublishStatusResponse } from '../../../shared/web-publish';
import { I18nProvider } from '../i18n/I18n';
import { webPublishClient } from './webPublishClient';
import { WebPublishStatsStrip } from './WebPublishStatsStrip';
import {
  gameSharePlayCounts,
  normalizeWebPublicationRecord,
  normalizeWebPublishStats,
  normalizeWebPublishStatus,
} from './webPublishStats';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const zeroStats: WebPublishStats = {
  plays: 0,
  uniquePlayers: 0,
  last7dPlays: 0,
  last7dUniquePlayers: 0,
  avgDurationSec: null,
  mobileRatio: null,
  errorCount: 0,
  lastPlayedAt: null,
  updatedAt: null,
};

describe('normalizeWebPublishStats', () => {
  it('fills every counter of a legacy record that predates the play fields', () => {
    expect(normalizeWebPublishStats({ views: 12, visitors: 5 })).toEqual(zeroStats);
  });

  it('keeps valid values and coerces malformed ones', () => {
    expect(normalizeWebPublishStats({
      plays: '27',
      uniquePlayers: 11.9,
      last7dPlays: -3,
      last7dUniquePlayers: Number.NaN,
      avgDurationSec: 95,
      mobileRatio: 1.4,
      errorCount: null,
      lastPlayedAt: 1700000000000,
      updatedAt: 'yesterday',
    })).toEqual({
      plays: 27,
      uniquePlayers: 11,
      last7dPlays: 0,
      last7dUniquePlayers: 0,
      avgDurationSec: 95,
      mobileRatio: 1,
      errorCount: 0,
      lastPlayedAt: 1700000000000,
      updatedAt: null,
    });
  });

  it('returns undefined when there is no record object', () => {
    for (const raw of [undefined, null, 'stats', 7, []]) {
      expect(normalizeWebPublishStats(raw)).toBeUndefined();
    }
  });
});

describe('publication and status normalization', () => {
  const legacyRecord = { slug: 's1', status: 'published', stats: { uniquePlayers: 4 } } as unknown as WebPublicationRecord;

  it('repairs stats on a record and leaves records without stats untouched', () => {
    expect(normalizeWebPublicationRecord(legacyRecord).stats).toEqual({ ...zeroStats, uniquePlayers: 4 });
    const bare = { slug: 's2' } as unknown as WebPublicationRecord;
    expect(normalizeWebPublicationRecord(bare)).toBe(bare);
    expect(normalizeWebPublicationRecord(null)).toBeNull();
    expect('stats' in normalizeWebPublicationRecord({ slug: 's3', stats: null } as unknown as WebPublicationRecord)).toBe(false);
  });

  it('repairs active, publications and deployments, tolerating missing lists', () => {
    const status = normalizeWebPublishStatus({ active: legacyRecord, publications: [legacyRecord] } as unknown as WebPublishStatusResponse);
    expect(status.active?.stats?.plays).toBe(0);
    expect(status.publications[0]!.stats?.last7dPlays).toBe(0);
    expect(status.deployments).toEqual([]);
  });

  it('normalizes status responses read through webPublishClient', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ targetKind: 'game', targetId: 'g1', active: legacyRecord, publications: [legacyRecord], deployments: [legacyRecord] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )));
    const status = await webPublishClient.getStatus('game', 'g1');
    expect(status.active?.stats).toEqual({ ...zeroStats, uniquePlayers: 4 });
    vi.unstubAllGlobals();
  });
});

describe('gameSharePlayCounts', () => {
  it('reads missing or malformed card summaries as zero', () => {
    expect(gameSharePlayCounts(undefined)).toEqual({ plays: 0, uniquePlayers: 0 });
    expect(gameSharePlayCounts({ status: 'published' } as never)).toEqual({ plays: 0, uniquePlayers: 0 });
    expect(gameSharePlayCounts({ status: 'published', plays: 8, uniquePlayers: null } as never)).toEqual({ plays: 8, uniquePlayers: 0 });
  });
});

describe('WebPublishStatsStrip with legacy cached stats', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  const render = async (stats: unknown) => {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WebPublishStatsStrip stats={stats as WebPublishStats} isLive />
        </I18nProvider>,
      );
    });
  };

  it('shows the empty hook when the record has no play counters', async () => {
    await render({ views: 12 });
    expect(container.querySelector('[data-testid="web-publish-stats-empty"]')).toBeTruthy();
  });

  it('renders the summary when only plays survived', async () => {
    await render({ plays: 9 });
    const strip = container.querySelector('[data-testid="web-publish-stats"]');
    expect(strip?.textContent).toContain('9');
    expect(container.querySelector('[data-testid="web-publish-stats-errors"]')).toBeNull();
  });
});
