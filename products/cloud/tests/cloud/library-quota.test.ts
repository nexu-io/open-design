import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LIBRARY_QUOTA_SETTINGS,
  libraryQuotaSettingsFromConfig,
  quotaForPlan,
  type LibraryQuotaConfigInput,
} from '../../src/services/library-quota-config.ts';
import {
  createLibraryQuotaGuard,
  libraryQuotaExceededError,
  quotaDecision,
  warningLevelFor,
} from '../../src/services/library-quota-ledger.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { CloudError } from '../../src/contracts/errors.ts';
import { createLibraryUsageRoutes } from '../../src/routes/library-usage.ts';
import { AssetLibraryService, validatePublicImportUrl } from '../../src/services/asset-library-service.ts';

const GIB = 1024 ** 3;

const baseConfig: LibraryQuotaConfigInput = {
  LIBRARY_QUOTA_HARD_BLOCK_ENABLED: false,
  LIBRARY_QUOTA_TIERS_GIB_JSON: undefined,
  LIBRARY_QUOTA_WORKSPACE_OVERRIDES_GIB_JSON: undefined,
  LIBRARY_QUOTA_WARNING_RATIO: 0.8,
  LIBRARY_QUOTA_CRITICAL_RATIO: 0.95,
  LIBRARY_QUOTA_BILLING_UNAVAILABLE_POLICY: 'fail_open',
  LIBRARY_QUOTA_RESERVATION_TTL_SEC: 1800,
  LIBRARY_QUOTA_GENERATION_ESTIMATE_IMAGE_MIB: 10,
  LIBRARY_QUOTA_GENERATION_ESTIMATE_VIDEO_MIB: 200,
  LIBRARY_QUOTA_GENERATION_ESTIMATE_AUDIO_MIB: 20,
};

test('default tiers follow the decided plan quotas', () => {
  const settings = libraryQuotaSettingsFromConfig(baseConfig);
  assert.equal(quotaForPlan('free', settings), 1 * GIB);
  assert.equal(quotaForPlan('Plus', settings), 5 * GIB);
  assert.equal(quotaForPlan('pro', settings), 20 * GIB);
  assert.equal(quotaForPlan('max', settings), 100 * GIB);
  assert.equal(quotaForPlan('enterprise', settings), 500 * GIB);
  assert.equal(quotaForPlan('mystery', settings), 1 * GIB);
  assert.equal(settings.hardBlockEnabled, false);
  assert.equal(settings.warningRatio, 0.8);
  assert.equal(settings.criticalRatio, 0.95);
  assert.deepEqual(DEFAULT_LIBRARY_QUOTA_SETTINGS.tiers, settings.tiers);
});

test('tier overrides merge over defaults and ignore malformed JSON', () => {
  const merged = libraryQuotaSettingsFromConfig({ ...baseConfig, LIBRARY_QUOTA_TIERS_GIB_JSON: '{"Plus":2,"team":50}' });
  assert.equal(quotaForPlan('plus', merged), 2 * GIB);
  assert.equal(quotaForPlan('team', merged), 50 * GIB);
  assert.equal(quotaForPlan('pro', merged), 20 * GIB);
  const broken = libraryQuotaSettingsFromConfig({ ...baseConfig, LIBRARY_QUOTA_TIERS_GIB_JSON: '{nope' });
  assert.equal(quotaForPlan('plus', broken), 5 * GIB);
});

test('without quota environment variables, over-quota writes remain observe-only', async () => {
  const config = parseConfig({
    APP_PRODUCT: 'opengame',
    AUTH_MODE: 'dev',
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://localhost/test',
    REDIS_URL: 'redis://localhost',
  } as NodeJS.ProcessEnv);
  assert.equal(config.LIBRARY_QUOTA_HARD_BLOCK_ENABLED, false);
  assert.equal(config.LIBRARY_QUOTA_WARNING_RATIO, 0.8);
  assert.equal(config.LIBRARY_QUOTA_CRITICAL_RATIO, 0.95);
  assert.equal(config.LIBRARY_QUOTA_BILLING_UNAVAILABLE_POLICY, 'fail_open');
  for (const input of [config, undefined]) {
    const guard = createLibraryQuotaGuard({ db: noDb, config: input, gateway: billing('free') });
    assert.equal(guard.settings.hardBlockEnabled, false);
    await guard.assertCapacity(ctx, 2 * GIB);
    assert.equal(await guard.reserve(ctx, 'upload:oversized', 2 * GIB), false);
  }
});

test('warning levels use the 80/95/100 thresholds', () => {
  const settings = DEFAULT_LIBRARY_QUOTA_SETTINGS;
  assert.equal(warningLevelFor(0.79, settings), 'normal');
  assert.equal(warningLevelFor(0.8, settings), 'warning');
  assert.equal(warningLevelFor(0.95, settings), 'critical');
  assert.equal(warningLevelFor(1, settings), 'exceeded');
});

test('hard block returns the standard 413 payload and counts reservations', () => {
  const usage = { quotaBytes: 100, usedBytes: 80, activeBytes: 70, trashBytes: 10, reservedBytes: 10, warningLevel: 'warning' as const };
  assert.equal(quotaDecision(usage, 10, true), null);
  const exceeded = quotaDecision(usage, 11, true);
  assert.equal(exceeded?.availableBytes, 10);
  assert.equal(exceeded?.suggestedAction, 'empty_trash');
  const error = libraryQuotaExceededError(exceeded!);
  assert.equal(error.code, 'LIBRARY_QUOTA_EXCEEDED');
  assert.equal(error.status, 413);
  assert.equal(error.details?.requiredBytes, 11);
  assert.equal(quotaDecision({ ...usage, trashBytes: 0 }, 11, true)?.suggestedAction, 'upgrade');
});

test('observe-only mode never blocks', () => {
  const full = { quotaBytes: 100, usedBytes: 100, activeBytes: 100, trashBytes: 0, reservedBytes: 0, warningLevel: 'exceeded' as const };
  assert.equal(quotaDecision(full, 1, false), null);
});

const noDb = undefined as never;
const ctx = { workspaceId: 'w' } as never;
const billing = (plan: string) => ({ getBillingSummary: async () => ({ plan, mediaEntitlement: 'not-included' }) });

test('workspace overrides win over the plan tier', () => {
  const settings = libraryQuotaSettingsFromConfig({
    ...baseConfig,
    LIBRARY_QUOTA_WORKSPACE_OVERRIDES_GIB_JSON: '{"WS-1":7}',
  });
  assert.equal(quotaForPlan('free', settings, 'ws-1'), 7 * GIB);
  assert.equal(quotaForPlan('free', settings, 'ws-2'), 1 * GIB);
});

test('guard skips billing and database work while hard block is disabled', async () => {
  let billingCalls = 0;
  const guard = createLibraryQuotaGuard({
    db: noDb,
    gateway: {
      getBillingSummary: async () => {
        billingCalls += 1;
        return { plan: 'free', mediaEntitlement: 'not-included' };
      },
    },
  });
  await guard.assertCapacity(ctx, 1);
  await guard.assertGeneration(ctx, 'video');
  assert.equal(await guard.reserve(ctx, 'upload:x', 1), false);
  assert.equal(billingCalls, 0);
});

test('billing outage follows the configured fail-open / fail-closed policy and is logged', async () => {
  const failing = { getBillingSummary: async () => { throw new Error('billing down'); } };
  const warnings: string[] = [];
  const logger = { warn: (message: string) => void warnings.push(message) };
  const open = createLibraryQuotaGuard({ db: noDb, gateway: failing, logger });
  assert.equal(await open.resolvePlan(ctx), null);
  assert.equal(warnings.length, 1, 'an outage is never silent');
  const closed = createLibraryQuotaGuard({
    db: noDb,
    gateway: failing,
    config: { ...baseConfig, LIBRARY_QUOTA_BILLING_UNAVAILABLE_POLICY: 'fail_closed' },
  });
  assert.equal(await closed.resolvePlan(ctx), 'free');
  const unavailable = createLibraryQuotaGuard({
    db: noDb,
    gateway: { getBillingSummary: async () => ({ plan: 'unknown', mediaEntitlement: 'unknown', unavailable: true }) },
  });
  assert.equal(await unavailable.resolvePlan(ctx), null);
});

test('with hard block on, a billing outage fails open without touching the database', async () => {
  const guard = createLibraryQuotaGuard({
    db: noDb,
    gateway: { getBillingSummary: async () => { throw new Error('down'); } },
    config: { ...baseConfig, LIBRARY_QUOTA_HARD_BLOCK_ENABLED: true },
  });
  await guard.assertGeneration(ctx, 'image');
  assert.equal(await guard.reserve(ctx, 'upload:y', 1), false);
});

test('with hard block on, a known plan reaches the capacity check', async () => {
  const guard = createLibraryQuotaGuard({
    db: noDb,
    gateway: billing('plus'),
    config: { ...baseConfig, LIBRARY_QUOTA_HARD_BLOCK_ENABLED: true },
  });
  // The database stub is undefined, so reaching it proves enforcement ran for the resolved plan.
  await assert.rejects(guard.assertGeneration(ctx, 'image'), TypeError);
});

test('every standard, team and legacy billing plan keeps its paid tier (never falls back to Free)', () => {
  const settings = libraryQuotaSettingsFromConfig(baseConfig);
  const expected: Record<string, number> = {
    free: 1, team_basic: 1,
    plus: 5, team_plus: 5, go_plus: 5, 'Go Plus': 5, go: 5, team_go: 5, team: 5,
    pro: 20, team_pro: 20, go_pro: 20,
    max: 100, team_max: 100, go_max: 100, ultra: 100, team_ultra: 100, 'team-max': 100,
    enterprise: 500, team_enterprise: 500,
  };
  for (const [plan, gib] of Object.entries(expected)) {
    assert.equal(quotaForPlan(plan, settings), gib * GIB, plan);
  }
  assert.equal(quotaForPlan(undefined, settings), 1 * GIB);
});

const gateUploadInput = (over: Record<string, unknown>) => ({
  purpose: 'project_asset', mimeType: 'image/png', sizeBytes: 5, instantCommit: false, ...over,
});

test('upload gate covers library uploads and project media that is copied into the library', async () => {
  const off = createLibraryQuotaGuard({ db: noDb, gateway: billing('plus') });
  await off.gateUpload(ctx, 'u1', gateUploadInput({}) as never);

  const guard = createLibraryQuotaGuard({
    db: noDb,
    gateway: billing('plus'),
    config: { ...baseConfig, LIBRARY_QUOTA_HARD_BLOCK_ENABLED: true },
  });
  // The database stub is undefined: reaching it proves the gate ran; resolving proves it was skipped.
  for (const over of [
    { purpose: 'library_asset', mimeType: 'application/zip' },
    { purpose: 'project_asset', mimeType: 'image/png' },
    { purpose: 'project_asset', mimeType: 'video/mp4' },
    { purpose: 'project_asset', mimeType: 'audio/mpeg', instantCommit: true },
    { purpose: 'project_asset', mimeType: 'application/octet-stream' },
  ]) {
    await assert.rejects(guard.gateUpload(ctx, 'u1', gateUploadInput(over) as never), TypeError, JSON.stringify(over));
  }
  await assert.rejects(guard.gateUpload(ctx, 'u1', gateUploadInput({ mimeType: 'text/plain' }) as never), TypeError);
  await guard.gateUpload(ctx, 'u1', gateUploadInput({ purpose: 'font' }) as never);
});

function usageApp(authOverrides: Record<string, unknown>) {
  const app = new Hono();
  app.onError((error, c) =>
    error instanceof CloudError ? c.json({ code: error.code }, error.status as 403) : c.json({ code: 'INTERNAL' }, 500));
  const base = {
    workspaceId: 'w', userId: 'u', role: 'admin', scopes: ['assets:read', 'workspace:admin'],
    authMode: 'dev', authMethod: 'session', ...authOverrides,
  };
  const auth = async (c: any, next: () => Promise<void>) => {
    c.set('auth', base);
    await next();
  };
  const guard = { settings: DEFAULT_LIBRARY_QUOTA_SETTINGS, resolvePlan: async () => 'free' } as never;
  app.route('/', createLibraryUsageRoutes({ db: noDb, guard, auth: auth as never }));
  return app;
}

test('usage route requires assets:read; reconcile requires a writable workspace, workspace:admin and admin role', async () => {
  const get = (app: Hono) => app.request('/workspaces/w/library/usage');
  const post = (app: Hono) => app.request('/workspaces/w/library/usage/reconcile?repair=true', { method: 'POST' });

  assert.equal((await get(usageApp({ scopes: ['projects:read'] }))).status, 403, 'missing assets:read');
  // Allowed requests get past the permission checks and only then fail on the missing database stub.
  assert.equal((await get(usageApp({ scopes: ['assets:read'] }))).status, 500);

  assert.equal((await post(usageApp({ effectiveWriteAccess: 'read_only' }))).status, 403, 'read_only workspace');
  assert.equal((await post(usageApp({ scopes: ['assets:read', 'assets:write'] }))).status, 403, 'missing workspace:admin');
  assert.equal((await post(usageApp({ role: 'editor' }))).status, 403, 'editor role');
  assert.equal((await post(usageApp({ workspaceId: 'other' }))).status, 403, 'other workspace');
  assert.equal((await post(usageApp({}))).status, 500, 'admin + workspace:admin reaches reconcile');
});

function importService(
  rows: unknown[],
  assertImport: (auth: unknown, executor?: unknown) => Promise<void>,
  seenExecutor?: { value?: unknown },
) {
  const select = () => {
    const chain: any = new Proxy(() => chain, {
      get: (_target, key) => (key === 'then' ? (resolve: (value: unknown) => void) => resolve(rows) : () => chain),
    });
    return chain;
  };
  const tx = { select };
  const db = { transaction: async (run: (value: unknown) => unknown) => run(tx) } as never;
  return new AssetLibraryService({
    db,
    storage: {} as never,
    queues: {} as never,
    libraryQuota: {
      assertImport: async (auth: unknown, executor?: unknown) => {
        if (seenExecutor) seenExecutor.value = executor;
        return assertImport(auth, executor);
      },
    } as never,
  });
}

test('import-url validates input and replays accepted requests before the capacity check', async () => {
  const url = 'https://example.com/a.png';
  const calls: string[] = [];
  const assertImport = async () => {
    calls.push('assert');
    throw new CloudError('LIBRARY_QUOTA_EXCEEDED', 'full', { status: 413 });
  };
  const base = { url, name: 'logo', requestId: 'req-import-00001' };
  const seenExecutor: { value?: unknown } = {};

  await assert.rejects(
    importService([], assertImport).importFromPublicUrl({ workspaceId: 'w' } as never, { ...base, expectedModality: 'nope' as never }),
    (error: CloudError) => error.status === 400,
  );
  assert.deepEqual(calls, [], 'invalid input returns 400 without touching quota');

  const inputHash = createHash('sha256').update(JSON.stringify({
    url: validatePublicImportUrl(url), name: 'logo', targetProjectId: null, targetAssetId: null,
    parentVersionId: null, itemId: null, expectedModality: null,
  })).digest('hex');
  const replay = await importService([{ inputHash, resourceId: 'job-1' }], assertImport)
    .importFromPublicUrl({ workspaceId: 'w' } as never, base);
  assert.deepEqual([replay.jobId, replay.replayed], ['job-1', true]);
  assert.deepEqual(calls, [], 'an accepted requestId replays even at the hard limit');

  await assert.rejects(
    importService([], assertImport, seenExecutor).importFromPublicUrl({ workspaceId: 'w' } as never, base),
    (error: CloudError) => error.status === 413,
  );
  assert.deepEqual(calls, ['assert'], 'a new import is capacity-checked');
  assert.ok(seenExecutor.value, 'capacity check receives the caller transaction');
});
