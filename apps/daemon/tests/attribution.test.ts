import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import express from 'express';
import type { AttributionClaimResponse } from '@open-design/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AnalyticsService } from '../src/analytics.js';
import { isLocalSameOrigin } from '../src/origin-validation.js';
import { createAttributionService, registerAttributionRoutes } from '../src/routes/attribution.js';
import { readInstallationFile, writeInstallationFile } from '../src/installation.js';
import { readAppConfig, type AppConfigPrefs, writeAppConfig } from '../src/app-config.js';
import { requestExpress } from './helpers/express-request.js';

function analyticsStub(): AnalyticsService {
  return {
    capture: vi.fn(),
    captureSafety: vi.fn(async () => undefined),
    mergeAnonymousPerson: vi.fn(async () => undefined),
    identifyGroup: vi.fn(async () => undefined),
    shutdown: vi.fn(async () => undefined),
  };
}

async function withTempData<T>(fn: (dataDir: string, home: string, installDir: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'od-attribution-'));
  const dataDir = join(root, 'data');
  const home = join(root, 'home');
  const installDir = join(root, 'channel');
  vi.stubEnv('OD_INSTALLATION_DIR', installDir);
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  try {
    await mkdir(dataDir);
    await mkdir(home);
    return await fn(dataDir, home, installDir);
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
}

const capturedAt = '2026-07-10T00:00:00.000Z';
const optOutAt = '2026-07-09T23:59:59.000Z';
const ledgerUrl = 'https://ledger.test/api/attribution';
const landingPage = 'open-design.ai/download/desktop';
const fullUtm = {
  utmSource: 'newsletter',
  utmMedium: 'email',
  utmCampaign: 'desktop-launch',
  utmContent: '/:hero',
  utmTerm: 'desktop editor',
};
const ledgerProperties = {
  od_page_name: 'Desktop download',
  od_utm_source: ' newsletter ',
  od_utm_medium: 'email',
  od_utm_campaign: 'desktop-launch',
  od_utm_content: '/:hero',
  od_utm_term: 'desktop editor',
};
const macClaim = { token: 'odtoken_mac_first', source: 'mac_where_froms', platform: 'macos' };

function consumedLedger(properties: Record<string, unknown> = {}): Response {
  return Response.json({ status: 'consumed', webDistinctId: 'web-anon-1', properties });
}

function claimRoute(dataDir: string, home: string, analytics: AnalyticsService, fetchImpl: typeof fetch) {
  const app = express();
  const service = registerAttributionRoutes(app, {
    analytics,
    appConfig: { readAppConfig },
    env: { HOME: home, OD_ATTRIBUTION_LEDGER_URL: ledgerUrl },
    fetchImpl,
    http: { isLocalSameOrigin, resolvedPortRef: { current: 17000 } },
    paths: { RUNTIME_DATA_DIR: dataDir },
  });
  return { app, service };
}

async function postClaim(app: express.Express, body: object): Promise<AttributionClaimResponse> {
  const res = await requestExpress(app, 'http://127.0.0.1:17000/api/attribution/claim', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(200);
  return res.json() as Promise<AttributionClaimResponse>;
}

function readJson(...parts: string[]): Promise<unknown> {
  return readFile(join(...parts), 'utf8').then((raw) => JSON.parse(raw));
}

async function expectNoHomeReceipt(home: string) {
  await expect(readFile(join(home, '.open-design', 'install-attribution.json'), 'utf8'))
    .rejects.toMatchObject({ code: 'ENOENT' });
}

describe('POST /api/attribution/claim', () => {
  beforeEach(() => { vi.setSystemTime(new Date(capturedAt)); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    { platform: 'macos', source: 'mac_where_froms', installCommand: 'desktop_installer_macos' },
    { platform: 'windows', source: 'windows_zone_identifier', installCommand: 'desktop_installer_windows' },
  ])('persists $platform acquisition locally with metrics disabled without merging', async ({ platform, source, installCommand }) => {
    await withTempData(async (dataDir, home, installDir) => {
      vi.setSystemTime(new Date(optOutAt));
      await writeAppConfig(dataDir, {
        installationId: 'install-before-consent',
        telemetry: { metrics: false },
      });
      vi.setSystemTime(new Date(capturedAt));
      const analytics = analyticsStub();
      const fetchImpl = vi.fn<typeof fetch>(async () => consumedLedger());
      const { app } = claimRoute(dataDir, home, analytics, fetchImpl);
      const token = 'odtoken_before_consent';
      const acquisition = { token, downloadSource: source, installCommand, capturedAt };

      const result = await postClaim(app, { source, token, platform });

      await expectNoHomeReceipt(home);
      await expect(readFile(join(dataDir, 'installation.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
      expect.soft(await readJson(installDir, 'installation.json')).toEqual({
        installationId: 'install-before-consent',
        acquisitionResetAt: optOutAt,
        pendingAttribution: { token, source, platform, capturedAt },
        acquisitionAttribution: acquisition,
      });
      expect.soft(result).toEqual({ ok: true, status: 'pending_consent', found: true, pending: true, merged: false });
      expect.soft(fetchImpl).not.toHaveBeenCalled();
      expect.soft(analytics.mergeAnonymousPerson).not.toHaveBeenCalled();
      expect.soft(analytics.captureSafety).not.toHaveBeenCalled();
    });
  });

  it('claims and merges with the default metrics setting for an empty app config', async () => {
    await withTempData(async (dataDir, home, installDir) => {
      const installationId = 'install-default-metrics';
      await writeFile(join(dataDir, 'app-config.json'), '{}', 'utf8');
      await writeInstallationFile(installDir, { installationId });
      const analytics = analyticsStub();
      const fetchImpl = vi.fn<typeof fetch>(async () => consumedLedger());
      const { app } = claimRoute(dataDir, home, analytics, fetchImpl);

      await expect(postClaim(app, macClaim)).resolves.toEqual({
        ok: true, status: 'claimed', found: true, pending: false, merged: true,
      });
      expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(`${ledgerUrl}/consume`, expect.objectContaining({
        method: 'POST', body: JSON.stringify({ installationId, token: macClaim.token }),
      }));
      expect(analytics.mergeAnonymousPerson).toHaveBeenCalledExactlyOnceWith({
        anonymousDistinctId: 'web-anon-1',
        distinctId: installationId,
        properties: {
          od_source_bound_at: capturedAt,
          od_source_resolution: 'download_token',
          od_download_token_source: macClaim.source,
        },
        insertId: `download-attribution-${macClaim.token}`,
      });
      expect(analytics.captureSafety).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        eventName: 'attribution_claim_result',
        distinctId: installationId,
        properties: { found: true, merged: true, source: macClaim.source, platform: macClaim.platform, status: 'claimed' },
      }));
      const acquisition = {
        token: macClaim.token, downloadSource: macClaim.source, installCommand: 'desktop_installer_macos', capturedAt,
      };
      expect(await readJson(installDir, 'installation.json')).toEqual({
        installationId,
        acquisitionAttribution: acquisition,
        attributionClaimedAt: capturedAt,
        attributionClaimResultAt: capturedAt,
      });
      await expectNoHomeReceipt(home);
      expect(await readJson(dataDir, 'app-config.json')).toEqual({});
    });
  });

  it.each([
    ['od_landing_page', 'https://open-design.ai/download/desktop?token=secret#hash'],
    ['od_landing_url', 'https://open-design.ai/download/desktop?token=secret#hash'],
    ['od_landing_url', 'https://user:pass@open-design.ai/download/desktop?token=secret#hash'],
  ])('enriches installation state after consent from %s (%s)', async (ledgerField, rawLanding) => {
    await withTempData(async (dataDir, home, installDir) => {
      vi.setSystemTime(new Date(optOutAt));
      await writeAppConfig(dataDir, { installationId: 'install-enrichment', telemetry: { metrics: false } });
      vi.setSystemTime(new Date(capturedAt));
      const analytics = analyticsStub();
      const properties = { ...ledgerProperties, [ledgerField]: rawLanding };
      const fetchImpl = vi.fn<typeof fetch>(async () => consumedLedger(properties));
      const { app, service } = claimRoute(dataDir, home, analytics, fetchImpl);
      const initial = {
        token: macClaim.token,
        downloadSource: macClaim.source,
        installCommand: 'desktop_installer_macos',
        capturedAt,
      };
      await expect(postClaim(app, macClaim)).resolves.toMatchObject({ status: 'pending_consent' });
      await expectNoHomeReceipt(home);
      await expect(postClaim(app, { ...macClaim, token: 'odtoken_competing' })).resolves.toMatchObject({ status: 'pending_consent' });
      expect(await readJson(installDir, 'installation.json')).toEqual({
        installationId: 'install-enrichment',
        acquisitionResetAt: optOutAt,
        pendingAttribution: { ...macClaim, capturedAt },
        acquisitionAttribution: initial,
      });
      await expectNoHomeReceipt(home);

      await writeAppConfig(dataDir, { telemetry: { metrics: true } });
      await expect(service.processPending()).resolves.toMatchObject({ status: 'claimed', pending: false, merged: true });
      expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(`${ledgerUrl}/consume`, expect.objectContaining({
        method: 'POST', body: JSON.stringify({ installationId: 'install-enrichment', token: macClaim.token }),
      }));
      expect(analytics.mergeAnonymousPerson).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        anonymousDistinctId: 'web-anon-1', distinctId: 'install-enrichment',
        properties: expect.objectContaining({ od_utm_content: '/:hero' }),
      }));

      const enriched = { ...initial, landingPage, pageName: 'Desktop download', ...fullUtm };
      expect.soft(await readJson(installDir, 'installation.json')).toEqual({
        installationId: 'install-enrichment',
        acquisitionResetAt: optOutAt,
        attributionClaimedAt: capturedAt,
        attributionClaimResultAt: capturedAt,
        acquisitionAttribution: enriched,
      });
      await expectNoHomeReceipt(home);
    });
  });

  it('does not restore or merge attribution when a ledger response arrives after identity rotation', async () => {
    await withTempData(async (dataDir, home, installDir) => {
      const oldId = 'install-before-rotation';
      const newId = 'install-after-rotation';
      await writeAppConfig(dataDir, { installationId: oldId, telemetry: { metrics: true } });
      const analytics = analyticsStub();
      let markLedgerStarted!: () => void;
      const ledgerStarted = new Promise<void>((resolve) => { markLedgerStarted = resolve; });
      let releaseLedgerResponse!: (response: Response) => void;
      const ledgerResponse = new Promise<Response>((resolve) => { releaseLedgerResponse = resolve; });
      const fetchImpl = vi.fn<typeof fetch>(() => {
        markLedgerStarted();
        return ledgerResponse;
      });
      const { app } = claimRoute(dataDir, home, analytics, fetchImpl);
      const claim = postClaim(app, macClaim);
      const acquisitionResetAt = '2026-07-10T00:00:01.000Z';
      const resetState = { installationId: newId, acquisitionResetAt };
      try {
        await Promise.race([
          ledgerStarted,
          claim.then((result) => { throw new Error(`Claim finished before reaching the ledger: ${result.status}`); }),
        ]);
        expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(`${ledgerUrl}/consume`, expect.objectContaining({
          method: 'POST', body: JSON.stringify({ installationId: oldId, token: macClaim.token }),
        }));
        expect(await readJson(installDir, 'installation.json')).toMatchObject({
          installationId: oldId,
          pendingAttribution: { ...macClaim, capturedAt },
          acquisitionAttribution: { token: macClaim.token, capturedAt },
        });
        await expectNoHomeReceipt(home);

        vi.setSystemTime(new Date(acquisitionResetAt));
        await writeAppConfig(dataDir, { installationId: newId });
        expect(await readJson(installDir, 'installation.json')).toEqual(resetState);
      } finally {
        releaseLedgerResponse(consumedLedger({ ...ledgerProperties, od_landing_page: landingPage }));
        await claim;
      }

      await expect(claim).resolves.toMatchObject({ status: 'invalid', merged: false, pending: false });
      expect(await readJson(installDir, 'installation.json')).toEqual(resetState);
      expect(analytics.mergeAnonymousPerson).not.toHaveBeenCalled();
      expect(analytics.captureSafety).not.toHaveBeenCalled();
      await expectNoHomeReceipt(home);
    });
  });
});

describe('download attribution service', () => {
  it('does not claim pre-delete attribution after metrics are re-enabled', async () => {
    await withTempData(async (dataDir, home, installDir) => {
      await writeInstallationFile(installDir, {
        installationId: 'install-before-delete',
        pendingAttribution: {
          token: 'odtoken_predelete',
          source: 'mac_where_froms',
          capturedAt: '2026-07-10T00:00:00.000Z',
        },
        attributionClaimedAt: '2026-07-10T00:00:01.000Z',
        attributionClaimResultAt: '2026-07-10T00:00:02.000Z',
      });
      await writeAppConfig(dataDir, {
        installationId: 'install-after-delete',
        telemetry: { metrics: false },
      });
      expect(await readInstallationFile(installDir)).toEqual({
        installationId: 'install-after-delete', acquisitionResetAt: expect.any(String),
      });

      await writeAppConfig(dataDir, { telemetry: { metrics: true } });
      const analytics = analyticsStub();
      const fetchImpl = vi.fn();
      const service = createAttributionService({
        analytics,
        appConfig: { readAppConfig },
        env: { HOME: home, OD_ATTRIBUTION_LEDGER_URL: ledgerUrl },
        fetchImpl: fetchImpl as unknown as typeof fetch,
        paths: { RUNTIME_DATA_DIR: dataDir },
      });

      await expect(service.processPending()).resolves.toBeNull();
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(analytics.mergeAnonymousPerson).not.toHaveBeenCalled();
    });
  });

  it('consumes a pending token and merges the landing person after consent', async () => {
    await withTempData(async (dataDir, home, installDir) => {
      await writeInstallationFile(installDir, {
        installationId: 'install-123',
        pendingAttribution: {
          token: 'odtoken_abcdef',
          source: 'mac_where_froms',
          capturedAt: '2026-07-10T00:00:00.000Z',
        },
      });
      const analytics = analyticsStub();
      const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
        status: 'consumed',
        webDistinctId: 'web-anon-1',
        properties: { od_utm_source: 'twitter', od_referrer: 'https://example.com' },
      }), { status: 200 }));
      const service = createAttributionService({
        analytics,
        appConfig: { readAppConfig: async () => ({ installationId: 'install-123', telemetry: { metrics: true } }) },
        env: { HOME: home, OD_ATTRIBUTION_LEDGER_URL: ledgerUrl },
        fetchImpl: fetchImpl as unknown as typeof fetch,
        paths: { RUNTIME_DATA_DIR: dataDir },
        now: () => new Date('2026-07-10T00:01:00.000Z'),
      });

      const result = await service.processPending();

      expect(result?.status).toBe('claimed');
      expect(fetchImpl).toHaveBeenCalledWith(
        'https://ledger.test/api/attribution/consume',
        expect.objectContaining({ method: 'POST' }),
      );
      expect(analytics.mergeAnonymousPerson).toHaveBeenCalledWith(expect.objectContaining({
        anonymousDistinctId: 'web-anon-1',
        distinctId: 'install-123',
      }));
      const installation = await readInstallationFile(installDir);
      expect(installation.pendingAttribution).toBeUndefined();
      expect(installation.attributionClaimedAt).toBe('2026-07-10T00:01:00.000Z');
    });
  });

  it('rejects a token already consumed by another installation as a shared installer', async () => {
    await withTempData(async (dataDir, home, installDir) => {
      await writeInstallationFile(installDir, {
        installationId: 'install-123',
        pendingAttribution: {
          token: 'odtoken_shared',
          source: 'windows_zone_identifier',
          capturedAt: '2026-07-10T00:00:00.000Z',
        },
      });
      const analytics = analyticsStub();
      const service = createAttributionService({
        analytics,
        appConfig: { readAppConfig: async (): Promise<AppConfigPrefs> => ({ installationId: 'install-123', telemetry: { metrics: true } }) },
        env: { HOME: home, OD_ATTRIBUTION_LEDGER_URL: ledgerUrl },
        fetchImpl: vi.fn(async () => new Response(JSON.stringify({ status: 'already_consumed_other' }), { status: 200 })) as unknown as typeof fetch,
        paths: { RUNTIME_DATA_DIR: dataDir },
      });

      const result = await service.processPending();

      expect(result?.status).toBe('shared_installer');
      expect(analytics.mergeAnonymousPerson).not.toHaveBeenCalled();
      expect(analytics.captureSafety).toHaveBeenCalledWith(expect.objectContaining({
        eventName: 'attribution_shared_installer',
        distinctId: 'install-123',
      }));
    });
  });

  it('mints a first-party browser bridge only with metrics consent and a ledger secret', async () => {
    await withTempData(async (dataDir, home) => {
      const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
        url: 'https://open-design.ai/clipper?od_bridge=odbr_12345678',
      }), { status: 200 }));
      const service = createAttributionService({
        analytics: analyticsStub(),
        appConfig: { readAppConfig: async () => ({ installationId: 'install-123', telemetry: { metrics: true } }) },
        env: { HOME: home, OD_ATTRIBUTION_LEDGER_URL: ledgerUrl, OD_ATTRIBUTION_LEDGER_TOKEN: 'secret' },
        fetchImpl: fetchImpl as unknown as typeof fetch,
        paths: { RUNTIME_DATA_DIR: dataDir },
      });

      await expect(service.bridgeUrl('https://open-design.ai/clipper')).resolves.toBe(
        'https://open-design.ai/clipper?od_bridge=odbr_12345678',
      );
      expect(fetchImpl).toHaveBeenCalledWith(
        'https://ledger.test/api/attribution/bridge/mint',
        expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer secret' }) }),
      );
      await expect(service.bridgeUrl('https://example.com/')).resolves.toBeNull();
    });
  });

  it('replays an idempotent merge when the same-installation ledger retry carries the recovered browser identity', async () => {
    await withTempData(async (dataDir, home) => {
      const analytics = analyticsStub();
      const fetchImpl = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'consumed', webDistinctId: 'web-1' }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'already_consumed_same', webDistinctId: 'web-1' }), { status: 200 }));
      const service = createAttributionService({
        analytics,
        appConfig: { readAppConfig: async () => ({ installationId: 'install-123', telemetry: { metrics: true } }) },
        env: { HOME: home, OD_ATTRIBUTION_LEDGER_URL: ledgerUrl },
        fetchImpl: fetchImpl as unknown as typeof fetch,
        paths: { RUNTIME_DATA_DIR: dataDir },
      });

      await expect(service.claim({ token: 'odtoken_repeat', source: 'manual' })).resolves.toMatchObject({ status: 'claimed', merged: true });
      await expect(service.claim({ token: 'odtoken_repeat', source: 'manual' })).resolves.toMatchObject({ status: 'already_claimed', merged: true });
      expect(analytics.mergeAnonymousPerson).toHaveBeenCalledTimes(2);
      expect(analytics.captureSafety).toHaveBeenCalledTimes(2);
    });
  });

  it('merges a pending token when its first visible ledger response is already_consumed_same', async () => {
    await withTempData(async (dataDir, home, installDir) => {
      await writeInstallationFile(installDir, {
        installationId: 'install-recovered',
        pendingAttribution: {
          token: 'odtoken_recovered', source: 'mac_where_froms', capturedAt: '2026-07-10T00:00:00.000Z',
        },
      });
      const analytics = analyticsStub();
      const service = createAttributionService({
        analytics,
        appConfig: { readAppConfig: async () => ({ installationId: 'install-recovered', telemetry: { metrics: true } }) },
        env: { HOME: home, OD_ATTRIBUTION_LEDGER_URL: ledgerUrl },
        fetchImpl: vi.fn(async () => new Response(JSON.stringify({
          status: 'already_consumed_same', webDistinctId: 'web-recovered', properties: { od_utm_source: 'retry' },
        }), { status: 200 })) as unknown as typeof fetch,
        paths: { RUNTIME_DATA_DIR: dataDir },
      });

      await expect(service.processPending()).resolves.toMatchObject({ status: 'already_claimed', merged: true });
      expect(analytics.mergeAnonymousPerson).toHaveBeenCalledWith(expect.objectContaining({
        anonymousDistinctId: 'web-recovered', distinctId: 'install-recovered',
      }));
      expect((await readInstallationFile(installDir)).pendingAttribution).toBeUndefined();
    });
  });
});
