import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { createDbPool, DEFAULT_PG_STATEMENT_TIMEOUT_MS } from '../../src/db/client.ts';
import { createMigrationPool } from '../../src/db/migrate.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { registerPrismVisualRoute } from '../../src/routes/prism-visual.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

function baseProdCloudEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    APP_PRODUCT: 'opengame',
    APP_DEPLOYMENT_MODE: 'cloud',
    APP_TRACKING_ENV: 'production',
    NODE_ENV: 'production',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: 'https://opengame.example.test',
    PREVIEW_PUBLIC_ORIGIN: 'https://preview.opengame.example.test',
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: 'https://idp.example.test',
    OIDC_CLIENT_ID: 'opengame-cloud',
    SESSION_SECRET: 's'.repeat(32),
    MODEL_GATEWAY_MODE: 'opendesign',
    OPENDESIGN_INTERNAL_API_TOKEN: 't'.repeat(32),
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opengame',
    REDIS_URL: 'redis://127.0.0.1:6379',
    APP_TELEMETRY: '0',
    ...overrides,
  };
}

describe('Production cloud startup latch and PG statement_timeout', () => {
  it('accepts a valid hardened production cloud configuration', () => {
    const config = parseConfig(
      baseProdCloudEnv({
        APP_GAME_ARCHIVE_IMPORT_ENABLED: 'false',
        PILOT_URLS: 'https://pilot-1.internal,https://pilot-2.internal',
        PILOT_GRANT_ENCRYPTION_KEY: 'k'.repeat(32),
        PILOT_OAUTH_CLIENT_ID: 'pilot-cloud-client',
        PILOT_OAUTH_CLIENT_SECRET: 'p'.repeat(32),
      }),
    );
    assert.equal(config.APP_DEPLOYMENT_MODE, 'cloud');
    assert.equal(config.APP_TRACKING_ENV, 'production');
    assert.equal(config.AUTH_MODE, 'oidc');
    assert.equal(config.ALLOW_INSECURE_DEV_AUTH, false);
    assert.equal(config.PAT_AUTH_ENABLED, false);
    assert.equal(config.MODEL_GATEWAY_MODE, 'opendesign');
    assert.equal(config.APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE, false);
    assert.equal(config.APP_GAME_ARCHIVE_IMPORT_ENABLED, false);
    assert.equal(config.PILOT_GRANT_ENCRYPTION_KEY, 'k'.repeat(32));
    assert.equal(config.PILOT_OAUTH_CLIENT_SECRET, 'p'.repeat(32));
    assert.equal(config.PG_STATEMENT_TIMEOUT_MS, 30_000);
  });

  it('rejects ALLOW_INSECURE_DEV_AUTH=true in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ ALLOW_INSECURE_DEV_AUTH: 'true' })),
      /INVALID_CONFIG: ALLOW_INSECURE_DEV_AUTH cannot be enabled in production cloud mode\./,
    );
  });

  it('rejects PAT_AUTH_ENABLED=true in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ PAT_AUTH_ENABLED: 'true' })),
      /INVALID_CONFIG: PAT_AUTH_ENABLED cannot be enabled in production cloud mode\./,
    );
  });

  it('rejects AUTH_MODE=dev in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ AUTH_MODE: 'dev' })),
      /INVALID_CONFIG: AUTH_MODE must be oidc in production cloud mode\./,
    );
  });

  it('rejects MODEL_GATEWAY_MODE=mock in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ MODEL_GATEWAY_MODE: 'mock' })),
      /INVALID_CONFIG: MODEL_GATEWAY_MODE=mock cannot be used in production cloud mode\./,
    );
  });

  it('rejects APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE=true in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE: 'true' })),
      /INVALID_CONFIG: APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE cannot be enabled in production cloud mode\./,
    );
  });

  it('rejects APP_GAME_ARCHIVE_IMPORT_ENABLED=true in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ APP_GAME_ARCHIVE_IMPORT_ENABLED: 'true' })),
      /INVALID_CONFIG: APP_GAME_ARCHIVE_IMPORT_ENABLED cannot be enabled in production cloud mode\./,
    );
  });

  it('requires PILOT_GRANT_ENCRYPTION_KEY and PILOT_OAUTH_CLIENT_SECRET when PILOT_URLS is configured in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ PILOT_URLS: 'https://pilot.internal' })),
      /INVALID_CONFIG: PILOT_GRANT_ENCRYPTION_KEY is required in production cloud mode when PILOT_URLS is configured\./,
    );

    assert.throws(
      () =>
        parseConfig(
          baseProdCloudEnv({
            PILOT_URLS: 'https://pilot.internal',
            PILOT_GRANT_ENCRYPTION_KEY: 'k'.repeat(32),
          }),
        ),
      /INVALID_CONFIG: PILOT_OAUTH_CLIENT_SECRET is required in production cloud mode when PILOT_URLS is configured\./,
    );

    // Empty/whitespace PILOT_URLS does not require Pilot secrets.
    const noPilot = parseConfig(baseProdCloudEnv({ PILOT_URLS: '   ,  ' }));
    assert.equal(noPilot.PILOT_GRANT_ENCRYPTION_KEY, undefined);
    assert.equal(noPilot.PILOT_OAUTH_CLIENT_SECRET, undefined);
  });

  it('requires a strictly cross-origin PREVIEW_PUBLIC_ORIGIN on api role in production cloud mode', () => {
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ PREVIEW_PUBLIC_ORIGIN: undefined })),
      /INVALID_CONFIG: PREVIEW_PUBLIC_ORIGIN must be configured in production cloud mode/,
    );
    assert.throws(
      () => parseConfig(baseProdCloudEnv({ PREVIEW_PUBLIC_ORIGIN: 'https://opengame.example.test' })),
      /INVALID_CONFIG: PREVIEW_PUBLIC_ORIGIN must be strictly cross-origin from APP_PUBLIC_ORIGIN in production cloud mode/,
    );
    // Background worker roles do not serve HTTP previews and do not require PREVIEW_PUBLIC_ORIGIN.
    const workerConfig = parseConfig(
      baseProdCloudEnv({ WORKER_ROLE: 'media', PREVIEW_PUBLIC_ORIGIN: undefined }),
    );
    assert.equal(workerConfig.WORKER_ROLE, 'media');
    assert.equal(workerConfig.PREVIEW_PUBLIC_ORIGIN, undefined);
  });

  it('fails closed when NODE_ENV=production in cloud mode and APP_TRACKING_ENV is unset, empty, prod, or unknown', () => {
    for (const trackingEnv of [undefined, '', 'prod', 'unknown']) {
      assert.throws(
        () => parseConfig(baseProdCloudEnv({ APP_TRACKING_ENV: trackingEnv, MODEL_GATEWAY_MODE: 'mock' })),
        /INVALID_CONFIG: MODEL_GATEWAY_MODE=mock cannot be used in production cloud mode\./,
        `expected latch for APP_TRACKING_ENV=${String(trackingEnv)}`,
      );
      assert.throws(
        () => parseConfig(baseProdCloudEnv({ APP_TRACKING_ENV: trackingEnv, AUTH_MODE: 'dev' })),
        /INVALID_CONFIG: AUTH_MODE must be oidc in production cloud mode\./,
        `expected AUTH_MODE latch for APP_TRACKING_ENV=${String(trackingEnv)}`,
      );
    }

    // APP_TRACKING_ENV=prod or production also activates the latch regardless of NODE_ENV.
    for (const trackingEnv of ['production', 'prod']) {
      assert.throws(
        () =>
          parseConfig(
            baseProdCloudEnv({
              NODE_ENV: 'development',
              APP_TRACKING_ENV: trackingEnv,
              APP_GAME_ARCHIVE_IMPORT_ENABLED: 'true',
            }),
          ),
        /INVALID_CONFIG: APP_GAME_ARCHIVE_IMPORT_ENABLED cannot be enabled in production cloud mode\./,
        `expected latch for NODE_ENV=development with APP_TRACKING_ENV=${trackingEnv}`,
      );
    }
  });

  it('permits controlled non-prod overrides when APP_TRACKING_ENV is in the non-prod allowlist even with NODE_ENV=production', () => {
    for (const trackingEnv of ['test', 'development']) {
      const nonProdCloud = parseConfig({
        APP_PRODUCT: 'opengame',
        APP_DEPLOYMENT_MODE: 'cloud',
        APP_TRACKING_ENV: trackingEnv,
        NODE_ENV: 'production',
        WORKER_ROLE: 'api',
        APP_PUBLIC_ORIGIN: `https://${trackingEnv}.opengame.example.test`,
        PREVIEW_PUBLIC_ORIGIN: `https://preview-${trackingEnv}.opengame.example.test`,
        AUTH_MODE: 'dev',
        ALLOW_INSECURE_DEV_AUTH: 'true',
        PAT_AUTH_ENABLED: 'true',
        MODEL_GATEWAY_MODE: 'mock',
        APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE: 'true',
        APP_GAME_ARCHIVE_IMPORT_ENABLED: 'true',
        PILOT_URLS: 'http://127.0.0.1:9001',
        DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opengame_test',
        REDIS_URL: 'redis://127.0.0.1:6379',
      });
      assert.equal(nonProdCloud.APP_DEPLOYMENT_MODE, 'cloud', trackingEnv);
      assert.equal(nonProdCloud.STUDIO_CSP_ENFORCE, trackingEnv === 'test', trackingEnv);
      assert.equal(nonProdCloud.AUTH_MODE, 'dev', trackingEnv);
      assert.equal(nonProdCloud.ALLOW_INSECURE_DEV_AUTH, true, trackingEnv);
      assert.equal(nonProdCloud.PAT_AUTH_ENABLED, true, trackingEnv);
      assert.equal(nonProdCloud.MODEL_GATEWAY_MODE, 'mock', trackingEnv);
      assert.equal(nonProdCloud.APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE, true, trackingEnv);
      assert.equal(nonProdCloud.APP_GAME_ARCHIVE_IMPORT_ENABLED, true, trackingEnv);
    }

    // staging/preview are also exempted from the cloud latch (passing through to Tracking v2's strict 3-state check).
    for (const trackingEnv of ['staging', 'preview']) {
      assert.throws(
        () =>
          parseConfig({
            APP_PRODUCT: 'opengame',
            APP_DEPLOYMENT_MODE: 'cloud',
            APP_TRACKING_ENV: trackingEnv,
            NODE_ENV: 'production',
            WORKER_ROLE: 'api',
            APP_PUBLIC_ORIGIN: `https://${trackingEnv}.opengame.example.test`,
            AUTH_MODE: 'dev',
            ALLOW_INSECURE_DEV_AUTH: 'true',
            PAT_AUTH_ENABLED: 'true',
            MODEL_GATEWAY_MODE: 'mock',
            APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE: 'true',
            APP_GAME_ARCHIVE_IMPORT_ENABLED: 'true',
            PILOT_URLS: 'http://127.0.0.1:9001',
            DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opengame_test',
            REDIS_URL: 'redis://127.0.0.1:6379',
          }),
        /INVALID_CONFIG: Unregistered APP_TRACKING_ENV/,
        trackingEnv,
      );
    }
  });

  it('parses PG_STATEMENT_TIMEOUT_MS, wires statement_timeout into createDbPool, and exempts migration pools by default', async () => {
    assert.equal(DEFAULT_PG_STATEMENT_TIMEOUT_MS, 30_000);
    assert.equal(parseConfig(baseProdCloudEnv()).PG_STATEMENT_TIMEOUT_MS, 30_000);
    assert.equal(parseConfig(baseProdCloudEnv({ PG_STATEMENT_TIMEOUT_MS: '' })).PG_STATEMENT_TIMEOUT_MS, 30_000);
    assert.equal(parseConfig(baseProdCloudEnv({ PG_STATEMENT_TIMEOUT_MS: '0' })).PG_STATEMENT_TIMEOUT_MS, 0);
    assert.equal(parseConfig(baseProdCloudEnv({ PG_STATEMENT_TIMEOUT_MS: '45000' })).PG_STATEMENT_TIMEOUT_MS, 45_000);

    for (const invalid of ['-1', '999', '1.5', 'not-a-number']) {
      assert.throws(() => parseConfig(baseProdCloudEnv({ PG_STATEMENT_TIMEOUT_MS: invalid })), /INVALID_CONFIG/, invalid);
    }

    const connectionString = 'postgres://postgres:postgres@127.0.0.1:5432/opengame';
    const defaultPool = createDbPool({ connectionString });
    const customPool = createDbPool({ connectionString, statementTimeoutMs: 12_000 });
    const disabledPool = createDbPool({ connectionString, statementTimeoutMs: 0 });
    const migrationPool = createMigrationPool({ connectionString });
    const customMigrationPool = createMigrationPool({ connectionString, statementTimeoutMs: 120_000 });
    try {
      assert.equal(defaultPool.options.statement_timeout, 30_000);
      assert.equal(customPool.options.statement_timeout, 12_000);
      assert.equal(disabledPool.options.statement_timeout, 0);
      assert.equal(migrationPool.options.statement_timeout, 0);
      assert.equal(customMigrationPool.options.statement_timeout, 120_000);
    } finally {
      await Promise.all([
        defaultPool.end(),
        customPool.end(),
        disabledPool.end(),
        migrationPool.end(),
        customMigrationPool.end(),
      ]);
    }
  });

  it('enforces the full (APP_TRACKING_ENV x NODE_ENV) matrix in APP_DEPLOYMENT_MODE=cloud', () => {
    const cleanCloudEnv = (overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv => {
      const env: NodeJS.ProcessEnv = {
        APP_PRODUCT: 'opengame',
        APP_DEPLOYMENT_MODE: 'cloud',
        WORKER_ROLE: 'api',
        APP_PUBLIC_ORIGIN: 'https://opengame.example.test',
        PREVIEW_PUBLIC_ORIGIN: 'https://preview.opengame.example.test',
        AUTH_MODE: 'oidc',
        OIDC_ISSUER: 'https://idp.example.test',
        OIDC_CLIENT_ID: 'opengame-cloud',
        SESSION_SECRET: 's'.repeat(32),
        MODEL_GATEWAY_MODE: 'opendesign',
        OPENDESIGN_INTERNAL_API_TOKEN: 't'.repeat(32),
        DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opengame',
        REDIS_URL: 'redis://127.0.0.1:6379',
        APP_TELEMETRY: '0',
      };
      for (const [key, value] of Object.entries(overrides)) {
        if (value === undefined) {
          delete env[key];
        } else {
          env[key] = value;
        }
      }
      return env;
    };

    const forbiddenCases: Array<{ overrides: Record<string, string>; pattern: RegExp; label: string }> = [
      {
        overrides: { ALLOW_INSECURE_DEV_AUTH: 'true' },
        pattern: /INVALID_CONFIG: ALLOW_INSECURE_DEV_AUTH cannot be enabled in production cloud mode\./,
        label: 'ALLOW_INSECURE_DEV_AUTH=true',
      },
      {
        overrides: { PAT_AUTH_ENABLED: 'true' },
        pattern: /INVALID_CONFIG: PAT_AUTH_ENABLED cannot be enabled in production cloud mode\./,
        label: 'PAT_AUTH_ENABLED=true',
      },
      {
        overrides: { AUTH_MODE: 'dev' },
        pattern: /INVALID_CONFIG: AUTH_MODE must be oidc in production cloud mode\./,
        label: 'AUTH_MODE=dev',
      },
      {
        overrides: { MODEL_GATEWAY_MODE: 'mock' },
        pattern: /INVALID_CONFIG: MODEL_GATEWAY_MODE=mock cannot be used in production cloud mode\./,
        label: 'MODEL_GATEWAY_MODE=mock',
      },
      {
        overrides: { APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE: 'true' },
        pattern: /INVALID_CONFIG: APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE cannot be enabled in production cloud mode\./,
        label: 'APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE=true',
      },
      {
        overrides: { APP_GAME_ARCHIVE_IMPORT_ENABLED: 'true' },
        pattern: /INVALID_CONFIG: APP_GAME_ARCHIVE_IMPORT_ENABLED cannot be enabled in production cloud mode\./,
        label: 'APP_GAME_ARCHIVE_IMPORT_ENABLED=true',
      },
      {
        overrides: { PILOT_URLS: 'https://pilot.internal' },
        pattern: /INVALID_CONFIG: PILOT_GRANT_ENCRYPTION_KEY is required in production cloud mode when PILOT_URLS is configured\./,
        label: 'PILOT_URLS without PILOT_GRANT_ENCRYPTION_KEY',
      },
      {
        overrides: {
          PILOT_URLS: 'https://pilot.internal',
          PILOT_GRANT_ENCRYPTION_KEY: 'k'.repeat(32),
        },
        pattern: /INVALID_CONFIG: PILOT_OAUTH_CLIENT_SECRET is required in production cloud mode when PILOT_URLS is configured\./,
        label: 'PILOT_URLS without PILOT_OAUTH_CLIENT_SECRET',
      },
    ];

    const assertLatchFires = (baseOverrides: Record<string, string | undefined>, context: string) => {
      for (const testCase of forbiddenCases) {
        assert.throws(
          () => parseConfig(cleanCloudEnv({ ...baseOverrides, ...testCase.overrides })),
          testCase.pattern,
          `${context}: expected latch on ${testCase.label}`,
        );
      }
    };

    const assertNonProdExempt = (baseOverrides: Record<string, string | undefined>, context: string) => {
      const parsed = parseConfig(
        cleanCloudEnv({
          ...baseOverrides,
          AUTH_MODE: 'dev',
          ALLOW_INSECURE_DEV_AUTH: 'true',
          PAT_AUTH_ENABLED: 'true',
          MODEL_GATEWAY_MODE: 'mock',
          APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE: 'true',
          APP_GAME_ARCHIVE_IMPORT_ENABLED: 'true',
          PILOT_URLS: 'http://127.0.0.1:9001',
        }),
      );
      assert.equal(parsed.APP_DEPLOYMENT_MODE, 'cloud', context);
      assert.equal(parsed.STUDIO_CSP_ENFORCE, baseOverrides.APP_TRACKING_ENV === 'test' && parsed.NODE_ENV !== 'test', context);
      assert.equal(parsed.AUTH_MODE, 'dev', context);
      assert.equal(parsed.ALLOW_INSECURE_DEV_AUTH, true, context);
      assert.equal(parsed.PAT_AUTH_ENABLED, true, context);
      assert.equal(parsed.MODEL_GATEWAY_MODE, 'mock', context);
      assert.equal(parsed.APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE, true, context);
      assert.equal(parsed.APP_GAME_ARCHIVE_IMPORT_ENABLED, true, context);
    };

    // Valid hardened config succeeds when both APP_TRACKING_ENV and NODE_ENV are omitted.
    const hardenedOmitted = parseConfig(cleanCloudEnv());
    assert.equal(hardenedOmitted.APP_DEPLOYMENT_MODE, 'cloud');
    assert.equal(hardenedOmitted.NODE_ENV, 'development');

    // 1) APP_TRACKING_ENV unset/blank + NODE_ENV unset/blank -> fail-closed latch fires.
    for (const trackingEnv of [undefined, ''] as const) {
      for (const nodeEnv of [undefined, ''] as const) {
        assertLatchFires(
          { APP_TRACKING_ENV: trackingEnv, NODE_ENV: nodeEnv },
          `trackingEnv=${String(trackingEnv)} nodeEnv=${String(nodeEnv)}`,
        );
      }
    }

    // 2) APP_TRACKING_ENV unset/blank + NODE_ENV=production -> fail-closed latch fires.
    for (const trackingEnv of [undefined, ''] as const) {
      assertLatchFires(
        { APP_TRACKING_ENV: trackingEnv, NODE_ENV: 'production' },
        `trackingEnv=${String(trackingEnv)} nodeEnv=production`,
      );
    }

    // 3) APP_TRACKING_ENV unset/blank + explicit NODE_ENV in development|test -> non-prod exempt.
    for (const trackingEnv of [undefined, ''] as const) {
      for (const nodeEnv of ['development', 'test'] as const) {
        assertNonProdExempt(
          { APP_TRACKING_ENV: trackingEnv, NODE_ENV: nodeEnv },
          `trackingEnv=${String(trackingEnv)} nodeEnv=${nodeEnv}`,
        );
      }
    }

    // 4) APP_TRACKING_ENV in production|prod + any NODE_ENV -> fail-closed latch fires.
    for (const trackingEnv of ['production', 'prod'] as const) {
      for (const nodeEnv of [undefined, 'development', 'test', 'production'] as const) {
        assertLatchFires(
          { APP_TRACKING_ENV: trackingEnv, NODE_ENV: nodeEnv },
          `trackingEnv=${trackingEnv} nodeEnv=${String(nodeEnv)}`,
        );
      }
    }

    // 5) APP_TRACKING_ENV in test|development + NODE_ENV unset|production -> non-prod exempt.
    for (const trackingEnv of ['test', 'development'] as const) {
      for (const nodeEnv of [undefined, 'production'] as const) {
        assertNonProdExempt(
          { APP_TRACKING_ENV: trackingEnv, NODE_ENV: nodeEnv },
          `trackingEnv=${trackingEnv} nodeEnv=${String(nodeEnv)}`,
        );
      }
    }
  });

  it('verifies checked-in k8s and docker-compose cloud manifests wire production signals and fail closed', () => {
    const parseConfigMapData = (yamlText: string): Record<string, string> => {
      const data: Record<string, string> = {};
      let inData = false;
      for (const line of yamlText.split(/\r?\n/)) {
        if (/^data:\s*$/.test(line)) {
          inData = true;
          continue;
        }
        if (inData && /^\S/.test(line)) {
          break;
        }
        if (!inData) continue;
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const match = /^([A-Z0-9_]+):\s*"([^"]*)"\s*$/.exec(trimmed);
        assert.ok(match, `unexpected ConfigMap data line: ${line}`);
        data[match[1]] = match[2];
      }
      return data;
    };

    type K8sEnvBinding =
      | { kind: 'literal'; value: string }
      | { kind: 'configMapKeyRef'; configMapName: string; key: string }
      | { kind: 'secretKeyRef'; secretName: string; key: string };

    const parseK8sDeploymentEnv = (yamlText: string): Map<string, K8sEnvBinding> => {
      const bindings = new Map<string, K8sEnvBinding>();
      const lines = yamlText.split(/\r?\n/);
      let inEnv = false;
      let envIndent = -1;
      let currentName: string | null = null;
      let refType: 'configMapKeyRef' | 'secretKeyRef' | null = null;
      let refName = '';
      let refKey = '';

      const flushRef = () => {
        if (currentName && refType && refName && refKey) {
          bindings.set(
            currentName,
            refType === 'configMapKeyRef'
              ? { kind: 'configMapKeyRef', configMapName: refName, key: refKey }
              : { kind: 'secretKeyRef', secretName: refName, key: refKey },
          );
        }
        refType = null;
        refName = '';
        refKey = '';
      };

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const indent = line.search(/\S/);
        if (!inEnv) {
          if (trimmed === 'env:') {
            inEnv = true;
            envIndent = indent;
          }
          continue;
        }
        if (indent <= envIndent) {
          flushRef();
          break;
        }
        const nameMatch = /^-\s+name:\s+([A-Z0-9_]+)\s*$/.exec(trimmed);
        if (nameMatch) {
          flushRef();
          currentName = nameMatch[1];
          continue;
        }
        if (!currentName) continue;
        const valueMatch = /^value:\s*"([^"]*)"\s*$/.exec(trimmed);
        if (valueMatch) {
          bindings.set(currentName, { kind: 'literal', value: valueMatch[1] });
          currentName = null;
          continue;
        }
        if (trimmed === 'configMapKeyRef:') {
          refType = 'configMapKeyRef';
          continue;
        }
        if (trimmed === 'secretKeyRef:') {
          refType = 'secretKeyRef';
          continue;
        }
        if (refType) {
          const refNameMatch = /^name:\s*(\S+)\s*$/.exec(trimmed);
          if (refNameMatch) refName = refNameMatch[1];
          const refKeyMatch = /^key:\s*(\S+)\s*$/.exec(trimmed);
          if (refKeyMatch) refKey = refKeyMatch[1];
        }
      }
      flushRef();
      return bindings;
    };

    const configMapText = fs.readFileSync(path.join(REPO_ROOT, 'deploy/k8s/configmap.yaml'), 'utf8');
    const configMapData = parseConfigMapData(configMapText);
    assert.equal(configMapData.APP_DEPLOYMENT_MODE, 'cloud');
    assert.equal(configMapData.NODE_ENV, 'production');

    const k8sRoles: Array<{
      role: 'api' | 'media' | 'render';
      file: string;
      secrets: Record<string, string>;
      requiredConfigKeys: string[];
    }> = [
      {
        role: 'api',
        file: 'deploy/k8s/api-deployment.yaml',
        secrets: {
          DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opengame',
          REDIS_URL: 'redis://127.0.0.1:6379',
          SESSION_SECRET: 's'.repeat(32),
          OPENDESIGN_INTERNAL_API_TOKEN: 't'.repeat(32),
        },
        requiredConfigKeys: [
          'APP_DEPLOYMENT_MODE',
          'NODE_ENV',
          'PREVIEW_PUBLIC_ORIGIN',
          'PAT_AUTH_ENABLED',
          'APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE',
          'APP_GAME_ARCHIVE_IMPORT_ENABLED',
        ],
      },
      {
        role: 'media',
        file: 'deploy/k8s/worker-media-deployment.yaml',
        secrets: {
          DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opengame',
          REDIS_URL: 'redis://127.0.0.1:6379',
          OPENDESIGN_INTERNAL_API_TOKEN: 't'.repeat(32),
        },
        requiredConfigKeys: ['APP_DEPLOYMENT_MODE', 'NODE_ENV'],
      },
      {
        role: 'render',
        file: 'deploy/k8s/worker-render-deployment.yaml',
        secrets: {
          DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opengame',
          REDIS_URL: 'redis://127.0.0.1:6379',
        },
        requiredConfigKeys: ['APP_DEPLOYMENT_MODE', 'NODE_ENV'],
      },
    ];

    for (const spec of k8sRoles) {
      const manifestText = fs.readFileSync(path.join(REPO_ROOT, spec.file), 'utf8');
      const envBindings = parseK8sDeploymentEnv(manifestText);
      for (const requiredKey of spec.requiredConfigKeys) {
        const binding = envBindings.get(requiredKey);
        assert.deepEqual(
          binding,
          { kind: 'configMapKeyRef', configMapName: 'openmotion-config', key: requiredKey },
          `${spec.file} must project ${requiredKey} from openmotion-config`,
        );
      }

      const projectedEnv: NodeJS.ProcessEnv = {};
      for (const [varName, binding] of envBindings.entries()) {
        if (binding.kind === 'literal') {
          projectedEnv[varName] = binding.value;
        } else if (binding.kind === 'configMapKeyRef') {
          assert.equal(binding.configMapName, 'openmotion-config', `${spec.file}: ${varName}`);
          assert.ok(binding.key in configMapData, `${spec.file}: missing ConfigMap key ${binding.key}`);
          projectedEnv[varName] = configMapData[binding.key];
        } else if (binding.kind === 'secretKeyRef' && binding.key in spec.secrets) {
          projectedEnv[varName] = spec.secrets[binding.key];
        }
      }

      const parsed = parseConfig(projectedEnv);
      assert.equal(parsed.APP_DEPLOYMENT_MODE, 'cloud', spec.file);
      assert.equal(parsed.NODE_ENV, 'production', spec.file);
      assert.equal(parsed.WORKER_ROLE, spec.role, spec.file);

      assert.throws(
        () => parseConfig({ ...projectedEnv, MODEL_GATEWAY_MODE: 'mock' }),
        /INVALID_CONFIG: MODEL_GATEWAY_MODE=mock cannot be used in production cloud mode\./,
        `${spec.file} must reject MODEL_GATEWAY_MODE=mock`,
      );
      assert.throws(
        () => parseConfig({ ...projectedEnv, PAT_AUTH_ENABLED: 'true' }),
        /INVALID_CONFIG: PAT_AUTH_ENABLED cannot be enabled in production cloud mode\./,
        `${spec.file} must reject PAT_AUTH_ENABLED=true`,
      );
    }

    const composeText = fs.readFileSync(path.join(REPO_ROOT, 'deploy/docker-compose.cloud.yml'), 'utf8');
    const composeEnvDefaults: Record<string, string> = {};
    let inComposeEnv = false;
    for (const line of composeText.split(/\r?\n/)) {
      if (/^\s{4}environment:\s*$/.test(line)) {
        inComposeEnv = true;
        continue;
      }
      if (inComposeEnv && /^\s{0,4}\S/.test(line)) {
        break;
      }
      if (!inComposeEnv) continue;
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const envMatch = /^([A-Z0-9_]+):\s*(.+?)\s*$/.exec(trimmed);
      assert.ok(envMatch, `unexpected compose environment line: ${line}`);
      const defaultMatch = /^\$\{[A-Z0-9_]+:-([^}]*)\}$/.exec(envMatch[2]);
      if (defaultMatch) {
        composeEnvDefaults[envMatch[1]] = defaultMatch[1];
      }
    }

    assert.match(composeText, /NODE_ENV:\s*\$\{NODE_ENV:-production\}/);
    assert.match(composeText, /APP_DEPLOYMENT_MODE:\s*\$\{APP_DEPLOYMENT_MODE:-cloud\}/);
    assert.equal(composeEnvDefaults.NODE_ENV, 'production');
    assert.equal(composeEnvDefaults.APP_DEPLOYMENT_MODE, 'cloud');

    const composeProjectedEnv: NodeJS.ProcessEnv = {
      APP_PRODUCT: 'opengame',
      NODE_ENV: composeEnvDefaults.NODE_ENV,
      APP_DEPLOYMENT_MODE: composeEnvDefaults.APP_DEPLOYMENT_MODE,
      APP_PUBLIC_ORIGIN: 'https://opengame.example.test',
      PREVIEW_PUBLIC_ORIGIN: 'https://preview.opengame.example.test',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://idp.example.test',
      OIDC_CLIENT_ID: 'opengame-cloud',
      SESSION_SECRET: 's'.repeat(32),
      MODEL_GATEWAY_MODE: 'opendesign',
      OPENDESIGN_INTERNAL_API_TOKEN: 't'.repeat(32),
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/opengame',
      REDIS_URL: 'redis://127.0.0.1:6379',
    };
    const composeParsed = parseConfig(composeProjectedEnv);
    assert.equal(composeParsed.NODE_ENV, 'production');
    assert.equal(composeParsed.APP_DEPLOYMENT_MODE, 'cloud');

    assert.throws(
      () => parseConfig({ ...composeProjectedEnv, ALLOW_INSECURE_DEV_AUTH: 'true' }),
      /INVALID_CONFIG: ALLOW_INSECURE_DEV_AUTH cannot be enabled in production cloud mode\./,
    );
    assert.throws(
      () => parseConfig({ ...composeProjectedEnv, AUTH_MODE: 'dev' }),
      /INVALID_CONFIG: AUTH_MODE must be oidc in production cloud mode\./,
    );
  });

  it('fails closed on /prism-visual.json in production cloud mode even when PRISM_CONTENT_ENV is unset or dev', async () => {
    const prodWithoutPrismEnv = parseConfig(baseProdCloudEnv());
    const appUnset = new Hono();
    registerPrismVisualRoute(appUnset, prodWithoutPrismEnv);
    const resUnset = await appUnset.fetch(new Request('https://opengame.example.test/prism-visual.json'));
    assert.equal(resUnset.status, 404);

    const prodWithDevContent = parseConfig(baseProdCloudEnv({ PRISM_CONTENT_ENV: 'dev' }));
    const appMisconfigured = new Hono();
    registerPrismVisualRoute(appMisconfigured, prodWithDevContent);
    const resDev = await appMisconfigured.fetch(new Request('https://opengame.example.test/prism-visual.json'));
    assert.equal(resDev.status, 404);

    const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const prodWithKey = parseConfig(baseProdCloudEnv({ PRISM_VISUAL_PUBLIC_KEY_PEM: pubPem }));
    const appEncrypted = new Hono();
    registerPrismVisualRoute(appEncrypted, prodWithKey);
    const resEnc = await appEncrypted.fetch(new Request('https://opengame.example.test/prism-visual.json'));
    assert.equal(resEnc.status, 200);
    const body = (await resEnc.json()) as Record<string, unknown>;
    assert.equal(body.alg, 'RSA-OAEP-256+A256GCM');
    assert.equal('routes' in body, false);
  });
});
