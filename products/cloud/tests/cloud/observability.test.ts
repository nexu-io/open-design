import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseTraceparent } from '@powerformer/lens/node';
import {
  DEFAULT_MAX_ERRORS_PER_SESSION,
  initBrowserObservability,
  resetBrowserObservabilityForTests,
  type SentryBrowserSdkLike,
} from '../../packages/observability/browser.ts';
import {
  RUNTIME_CONFIG_GLOBAL_KEY,
  RUNTIME_CONFIG_PLACEHOLDER,
  buildBrowserObservabilityConfig,
  injectRuntimeConfigIntoHtml,
  parseSentryDsn,
  readBrowserObservabilityConfig,
  serializeRuntimeConfigScript,
} from '../../packages/observability/config.ts';
import { buildBrowserTrackingRuntimeConfig } from '../../shared/tracking-runtime-config.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import {
  sanitizeHeaders,
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeText,
  sanitizeUrl,
  shouldDropBrowserEvent,
} from '../../packages/observability/sanitize.ts';
import {
  createSentryVitePlugins,
  deriveDeterministicDebugId,
  resolveObservabilityBuildConfig,
  resolveStudioSourcemapOption,
} from '../../packages/observability/vite.ts';
import { createApiApp, serveStaticAsset, type ApiEventBusPort, type ApiQueuesPort } from '../../src/entrypoints/api.ts';
import type { AuthStore } from '../../src/auth/store.ts';
import { amrIdentityClientFromAppConfig } from '../../src/auth/amr-identity.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import type { Database } from '../../src/db/client.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createLogger } from '../../src/infra/logger.ts';
import {
  createCloudNodeLens,
  lensLogContextProvider,
  promoteSentryDisabledTraceparent,
} from '../../src/infra/node-lens.ts';
import { attachTraceCarrier, extractTraceCarrier, validateMediaGeneratePayload } from '../../src/infra/queues.ts';
import {
  gameServiceFetch,
  registerGameRequestContextBridge,
  withGameRequestHeaders,
} from '../../gateway/cloud/shelf/request-context.ts';
import { prismPublicOrigin } from '../../shared/prism-publication.ts';
import { VERSION } from '../../shared/version.ts';

const TEST_DSN = 'https://publickey@sentry.example.invalid/42';
const LOOPBACK_DSN = 'http://publickey@127.0.0.1:9000/7';

function baseDevEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'development',
    WORKER_ROLE: 'api',
    APP_PRODUCT: 'openmotion',
    AUTH_MODE: 'dev',
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379',
    S3_ENDPOINT: 'http://127.0.0.1:9000',
    S3_BUCKET: 'openmotion',
    ...overrides,
  };
}

function createStubApiDeps(runtimeRoot: string, envOverrides: Record<string, string | undefined> = {}) {
  const config = parseConfig(baseDevEnv(envOverrides));
  const db = {} as unknown as Database;
  const storage = {} as unknown as StoragePort;
  const queues = {} as unknown as ApiQueuesPort;
  const eventBus = {
    publish: async () => {},
    subscribe: () => () => {},
    checkHealth: async () => true,
  } as unknown as ApiEventBusPort;

  return createApiApp({
    config,
    db,
    storage,
    queues,
    eventBus,
    runtimeRoot,
    disableWelcomeBootstrap: true,
  });
}

describe('@openmotion/observability config & HTML runtime injection', () => {
  it('validates Sentry DSNs strictly and fails closed on invalid inputs', () => {
    assert.equal(parseSentryDsn(TEST_DSN), TEST_DSN);
    assert.equal(parseSentryDsn(LOOPBACK_DSN), LOOPBACK_DSN);
    assert.equal(parseSentryDsn(''), null);
    assert.equal(parseSentryDsn(undefined), null);
    assert.equal(parseSentryDsn('http://publickey@sentry.example.invalid/42'), null);
    assert.equal(parseSentryDsn('https://sentry.example.invalid/42'), null);
    assert.equal(parseSentryDsn('https://publickey@sentry.example.invalid/not-a-number'), null);
    assert.equal(parseSentryDsn('https://publickey@sentry.example.invalid/42?extra=1'), null);
  });

  it('builds normalized config and safely escapes inline HTML injection payloads', () => {
    const disabled = buildBrowserObservabilityConfig({ dsn: '' });
    assert.equal(disabled, null);
    assert.equal(serializeRuntimeConfigScript(null), '');

    const config = buildBrowserObservabilityConfig({
      dsn: TEST_DSN,
      environment: 'staging</script><img src=x>',
      release: "openmotion@1.2.3-$'-$$-$&",
      tracesSampleRate: 1.5,
      previewOrigin: 'https://preview.openmotion.example.com/extra/path',
      appVersion: '1.2.3',
    });
    assert.ok(config);
    assert.equal(config.tracesSampleRate, 1);
    assert.equal(config.previewOrigin, 'https://preview.openmotion.example.com');

    const html = `<!doctype html><html><head>${RUNTIME_CONFIG_PLACEHOLDER}</head><body><main>ok</main></body></html>`;
    const rendered = injectRuntimeConfigIntoHtml(html, config);
    assert.ok(!rendered.includes(RUNTIME_CONFIG_PLACEHOLDER));
    assert.ok(!rendered.includes('staging</script>'));
    assert.ok(rendered.includes('\\u003c/script\\u003e'));
    assert.ok(rendered.includes(`"release":"openmotion@1.2.3-$'-$$-$\\u0026"`));
    assert.equal(rendered.match(/<main>ok<\/main>/g)?.length, 1);
    assert.ok(rendered.includes(`<script type="application/json" id="${RUNTIME_CONFIG_GLOBAL_KEY}">`));

    const strippedHtml = injectRuntimeConfigIntoHtml(html, null);
    assert.equal(strippedHtml, '<!doctype html><html><head></head><body><main>ok</main></body></html>');

    const roundTripped = readBrowserObservabilityConfig({
      [RUNTIME_CONFIG_GLOBAL_KEY]: config,
    });
    assert.deepEqual(roundTripped, config);
  });
});

describe('@openmotion/observability sanitization & noise filtering', () => {
  it('redacts sensitive query params, headers, cookies, tokens, and emails', () => {
    const previewUrl =
      'https://preview.openmotion.example.com/api/projects/p1/preview?preview_token=secret123&mode=live';
    const cleanedPreview = sanitizeUrl(previewUrl);
    assert.ok(!cleanedPreview.includes('secret123'));
    assert.ok(cleanedPreview.includes('mode=live'));

    const assetToken = 'om_pt_synthetic.signature';
    const assetPath = `/api/projects/p1/preview/~assets/${assetToken}/test.css`;
    assert.ok(!sanitizeUrl(assetPath).includes(assetToken));
    assert.ok(!sanitizeUrl('/preview?pt=secret123').includes('secret123'));
    assert.ok(!sanitizeText(`Fetch failed at ${assetPath}`).includes(assetToken));

    const s3Url =
      'https://s3.example.com/bucket/blob?X-Amz-Signature=deadbeef&X-Amz-Credential=cred123&v=1';
    const cleanedS3 = sanitizeUrl(s3Url);
    assert.ok(!cleanedS3.includes('deadbeef'));
    assert.ok(!cleanedS3.includes('cred123'));
    assert.ok(cleanedS3.includes('v=1'));

    const syntheticPat = ['om', 'pat', 'synthetic12345'].join('_');
    const syntheticSentryToken = ['sntrys', 'synthetic12345'].join('_');
    const redactedText = sanitizeText(
      `Authorization: Bearer abc.def.ghi pat=${syntheticPat} sentry=${syntheticSentryToken} email=dev@example.com`,
    );
    assert.ok(!redactedText.includes('abc.def.ghi'));
    assert.ok(!redactedText.includes(syntheticPat));
    assert.ok(!redactedText.includes(syntheticSentryToken));
    assert.ok(!redactedText.includes('dev@example.com'));

    const headers = sanitizeHeaders({
      Authorization: 'Bearer secret-token',
      Cookie: 'om_session=secret',
      'X-Custom': 'safe-value',
    });
    assert.equal(headers?.Authorization, '[redacted]');
    assert.equal(headers?.Cookie, '[redacted]');
    assert.equal(headers?.['X-Custom'], 'safe-value');

    const event = sanitizeSentryEvent(
      {
        message: `Failed loading ${previewUrl}`,
        request: {
          url: `https://motion.example.com/auth/callback?code=oauth-code-1&state=oauth-state-2`,
          headers: { Cookie: 'om_session=abc', Accept: 'application/json' },
          cookies: { om_session: 'abc' },
          data: { prompt: 'private prompt content' },
        },
        breadcrumbs: [
          { category: 'fetch', data: { url: 'https://sentry.example.invalid/api/42/envelope/' } },
          { category: 'fetch', data: { url: s3Url } },
        ],
      },
      { dsnOrigin: 'https://sentry.example.invalid' },
    );
    assert.ok(!event.message?.includes('secret123'));
    assert.ok(!event.request?.url?.includes('oauth-code-1'));
    assert.ok(!event.request?.url?.includes('oauth-state-2'));
    assert.equal(event.request?.cookies, undefined);
    assert.equal(event.request?.data, undefined);
    assert.equal(event.breadcrumbs?.length, 1);
    assert.ok(!String(event.breadcrumbs?.[0]?.data?.url).includes('deadbeef'));

    assert.equal(
      sanitizeSentryBreadcrumb(
        { category: 'fetch', data: { url: 'https://sentry.example.invalid/api/42/envelope/' } },
        { dsnOrigin: 'https://sentry.example.invalid' },
      ),
      null,
    );
  });

  it('drops ResizeObserver, AbortError, composition asset errors, extension stacks, and preview-origin errors', () => {
    const previewOrigin = 'https://preview.openmotion.example.com';

    assert.equal(
      shouldDropBrowserEvent({ message: 'ResizeObserver loop completed with undelivered notifications.' }),
      true,
    );
    assert.equal(
      shouldDropBrowserEvent(
        { exception: { values: [{ type: 'AbortError', value: 'The user aborted a request.' }] } },
      ),
      true,
    );
    assert.equal(
      shouldDropBrowserEvent({
        exception: { values: [{ type: 'MediaError', value: 'MEDIA_ERR_SRC_NOT_SUPPORTED' }] },
      }),
      true,
    );
    assert.equal(
      shouldDropBrowserEvent({
        exception: {
          values: [
            {
              type: 'Error',
              value: 'extension boom',
              stacktrace: {
                frames: [{ filename: 'chrome-extension://abcdef/content.js' }],
              },
            },
          ],
        },
      }),
      true,
    );
    assert.equal(
      shouldDropBrowserEvent(
        {
          exception: {
            values: [
              {
                type: 'TypeError',
                value: 'user script failed',
                stacktrace: {
                  frames: [
                    {
                      abs_path:
                        'https://preview.openmotion.example.com/api/projects/p1/preview/index.js',
                    },
                  ],
                },
              },
            ],
          },
        },
        undefined,
        { previewOrigin },
      ),
      true,
    );
    assert.equal(
      shouldDropBrowserEvent(
        {
          exception: {
            values: [
              {
                type: 'TypeError',
                value: 'timeline crash',
                stacktrace: {
                  frames: [{ abs_path: 'https://motion.example.com/editor-assets/index-abc.js' }],
                },
              },
            ],
          },
        },
        undefined,
        { previewOrigin },
      ),
      false,
    );

    // Keep first-party Studio fetch/storage failures, ErrorBoundary crashes, and wrapped exception chains.
    const studioFrame = { abs_path: 'https://motion.example.com/editor-assets/index-abc.js' };
    assert.equal(
      shouldDropBrowserEvent({
        exception: { values: [{ type: 'TypeError', value: 'Failed to fetch', stacktrace: { frames: [studioFrame] } }] },
      }),
      false,
    );
    assert.equal(
      shouldDropBrowserEvent({
        exception: { values: [{ type: 'QuotaExceededError', value: 'Quota exceeded', stacktrace: { frames: [studioFrame] } }] },
      }),
      false,
    );
    assert.equal(
      shouldDropBrowserEvent({
        exception: {
          values: [
            { type: 'TypeError', value: 'Failed to fetch' },
            { type: 'Error', value: 'Studio boot failed', stacktrace: { frames: [studioFrame] } },
          ],
        },
      }),
      false,
    );
    assert.equal(
      shouldDropBrowserEvent({
        tags: { error_boundary: 'StudioErrorBoundary' },
        exception: { values: [{ type: 'TypeError', value: 'Failed to fetch' }] },
      }),
      false,
    );
    // Drop stackless browser noise and explicit offline fetch rejections.
    assert.equal(shouldDropBrowserEvent({ message: 'Script error.' }), true);
    assert.equal(
      shouldDropBrowserEvent({ exception: { values: [{ type: 'TypeError', value: 'Failed to fetch' }] } }),
      true,
    );
    assert.equal(
      shouldDropBrowserEvent({
        exception: {
          values: [
            {
              type: 'TypeError',
              value: 'The Internet connection appears to be offline.',
              stacktrace: { frames: [studioFrame] },
            },
          ],
        },
      }),
      true,
    );
  });
});

describe('@openmotion/observability Vite sourcemap & zero-dependency Debug ID plugin', () => {
  it('resolves sourcemap modes and injects deterministic Debug IDs without external CLI deps', async (t) => {
    assert.equal(resolveStudioSourcemapOption({}), true);
    assert.equal(resolveObservabilityBuildConfig({}).injectDebugIds, false);
    assert.equal(createSentryVitePlugins({}).length, 0);

    assert.equal(resolveStudioSourcemapOption({ STUDIO_SOURCEMAP: 'false' }), false);
    assert.equal(resolveObservabilityBuildConfig({ STUDIO_SOURCEMAP: 'false' }).injectDebugIds, false);

    assert.equal(resolveStudioSourcemapOption({ STUDIO_SOURCEMAP: 'hidden' }), 'hidden');
    assert.equal(resolveObservabilityBuildConfig({ STUDIO_SOURCEMAP: 'hidden' }).injectDebugIds, true);
    assert.equal(
      resolveObservabilityBuildConfig({ STUDIO_SOURCEMAP: 'hidden', SENTRY_DEBUG_IDS: '' }).injectDebugIds,
      true,
    );

    assert.equal(resolveStudioSourcemapOption({ STUDIO_SOURCEMAP: 'false', SENTRY_DEBUG_IDS: 'true' }), 'hidden');
    assert.equal(
      resolveObservabilityBuildConfig({ STUDIO_SOURCEMAP: 'hidden', SENTRY_DEBUG_IDS: 'false' }).injectDebugIds,
      false,
    );

    const id1 = deriveDeterministicDebugId('editor-assets/app.js\0console.log(1);');
    const id2 = deriveDeterministicDebugId('editor-assets/app.js\0console.log(1);');
    assert.equal(id1, id2);
    assert.match(id1, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const outDir = await mkdtemp(path.join(tmpdir(), 'om-obs-vite-'));
    t.after(() => rm(outDir, { recursive: true, force: true }));
    await mkdir(path.join(outDir, 'editor-assets'), { recursive: true });
    const jsPath = path.join(outDir, 'editor-assets/index-abc.js');
    const mapPath = `${jsPath}.map`;
    await writeFile(jsPath, 'console.log("studio");', 'utf8');
    await writeFile(
      mapPath,
      JSON.stringify({ version: 3, sources: ['src/main.tsx'], mappings: '' }),
      'utf8',
    );

    const plugins = createSentryVitePlugins({ STUDIO_SOURCEMAP: 'hidden' });
    assert.equal(plugins.length, 1);
    const plugin = plugins[0] as unknown as {
      enforce?: string;
      writeBundle: (
        options: { dir?: string },
        bundle: Record<string, Record<string, unknown>>,
      ) => Promise<void>;
    };
    assert.equal(plugin.enforce, 'post');
    const bundle: Record<string, Record<string, unknown>> = {
      'editor-assets/index-abc.js': {
        type: 'chunk',
        fileName: 'editor-assets/index-abc.js',
        code: 'console.log("studio");',
      },
      'editor-assets/index-abc.js.map': {
        type: 'asset',
        fileName: 'editor-assets/index-abc.js.map',
        source: JSON.stringify({ version: 3, sources: ['src/main.tsx'], mappings: '' }),
      },
    };
    await plugin.writeBundle({ dir: outDir }, bundle);

    const updatedCode = await readFile(jsPath, 'utf8');
    const updatedMap = JSON.parse(await readFile(mapPath, 'utf8')) as {
      debugId?: string;
    };
    assert.ok(updatedMap.debugId);
    assert.match(updatedMap.debugId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.ok(updatedCode.includes(`//# debugId=${updatedMap.debugId}`));
    assert.ok(updatedCode.includes('_sentryDebugIds'));
    assert.ok(!updatedCode.includes('sourceMappingURL='));
  });
});

describe('Cloud infra config & API runtime injection + production sourcemap guard', () => {
  it('validates SENTRY_WEB_* env vars in parseConfig and syncs deploy defaults', async () => {
    const defaultCfg = parseConfig(baseDevEnv({ SENTRY_TRACES_SAMPLE_RATE: '', SENTRY_ERROR_SAMPLE_RATE: '' }));
    assert.equal(defaultCfg.SENTRY_WEB_DSN, undefined);
    assert.equal(defaultCfg.SENTRY_TRACES_SAMPLE_RATE, 0);
    assert.equal(defaultCfg.SENTRY_ERROR_SAMPLE_RATE, undefined);

    const configMapText = await readFile(path.resolve('deploy/k8s/configmap.yaml'), 'utf8');
    const apiDeployText = await readFile(path.resolve('deploy/k8s/api-deployment.yaml'), 'utf8');
    const composeText = await readFile(path.resolve('deploy/docker-compose.services.yml'), 'utf8');
    assert.match(configMapText, /SENTRY_TRACES_SAMPLE_RATE:\s*"0"/);
    assert.match(configMapText, /SENTRY_ERROR_SAMPLE_RATE:\s*""/);
    assert.match(apiDeployText, /name:\s*SENTRY_ERROR_SAMPLE_RATE/);
    assert.match(composeText, /SENTRY_TRACES_SAMPLE_RATE:\s*\$\{SENTRY_TRACES_SAMPLE_RATE:-0\}/);
    assert.match(composeText, /SENTRY_ERROR_SAMPLE_RATE:\s*\$\{SENTRY_ERROR_SAMPLE_RATE:-\}/);

    const configured = parseConfig(
      baseDevEnv({
        SENTRY_WEB_DSN: TEST_DSN,
        SENTRY_ENVIRONMENT: 'staging',
        SENTRY_RELEASE: 'openmotion@2.0.0',
        SENTRY_TRACES_SAMPLE_RATE: '0.25',
        SENTRY_ERROR_SAMPLE_RATE: '0.5',
      }),
    );
    assert.equal(configured.SENTRY_WEB_DSN, TEST_DSN);
    assert.equal(configured.SENTRY_ENVIRONMENT, 'staging');
    assert.equal(configured.SENTRY_RELEASE, 'openmotion@2.0.0');
    assert.equal(configured.SENTRY_TRACES_SAMPLE_RATE, 0.25);
    assert.equal(configured.SENTRY_ERROR_SAMPLE_RATE, 0.5);

    assert.throws(
      () => parseConfig(baseDevEnv({ SENTRY_WEB_DSN: 'https://example.com/not-a-dsn' })),
      /INVALID_CONFIG/,
    );
    assert.throws(
      () => parseConfig(baseDevEnv({ SENTRY_TRACES_SAMPLE_RATE: '1.5' })),
      /INVALID_CONFIG/,
    );
    assert.throws(
      () => parseConfig(baseDevEnv({ SENTRY_ERROR_SAMPLE_RATE: '1.5' })),
      /INVALID_CONFIG/,
    );
  });

  it('isolates the managed image DSN while preserving operator reporting on other deployments', async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'og-web-sentry-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(path.join(root, 'studio/build'), { recursive: true });
    await mkdir(path.join(root, 'shared'));
    await writeFile(path.join(root, 'studio/build/index.html'), '<html><head></head><body></body></html>');
    await mkdir(path.join(root, 'deploy'));
    await mkdir(path.join(root, '.git'));
    const script = path.join(root, 'deploy/build-web-sentry.mjs');
    await copyFile('deploy/build-web-sentry.mjs', script);
    await writeFile(path.join(root, '.git/HEAD'), 'AABBCC112233445566778899aabbccddeeff0011\n');
    const build = (dsn: string, commit = '', environment = '') => execFileSync(process.execPath,
      [script, dsn, environment, commit, TEST_DSN], { cwd: root });
    const render = async (deployment?: string, hostname = 'apps.open-design.ai', mode = 'cloud', runtimeDsn?: string) => {
      const api = createStubApiDeps(root, {
        APP_PRODUCT: 'opengame', APP_DEPLOYMENT_MODE: mode, APP_PUBLIC_ORIGIN: 'https://' + hostname,
        SENTRY_WEB_DSN: runtimeDsn, SENTRY_RELEASE: runtimeDsn ? 'operator@version' : undefined, SENTRY_ENVIRONMENT: deployment,
      });
      const html = await (await api.app.request('/')).text();
      assert.equal(api.sentryWebEnabled, html.includes(RUNTIME_CONFIG_GLOBAL_KEY));
      return html;
    };
    assert.ok(!(await render('production', 'apps.open-design.ai', 'cloud', LOOPBACK_DSN)).includes(RUNTIME_CONFIG_GLOBAL_KEY));
    build('', 'abcdef123456');
    assert.ok(!(await render('production')).includes(RUNTIME_CONFIG_GLOBAL_KEY));
    build('managed');
    const testDomain = new URL(prismPublicOrigin('dev')).hostname.slice(2);
    for (const mode of ['local', 'hybrid']) {
      assert.ok(!(await render('production', 'apps.open-design.ai', mode)).includes(RUNTIME_CONFIG_GLOBAL_KEY));
    }
    for (const env of ['production', 'test', 'lane']) {
      assert.ok(!(await render(env, 'apps.example.com')).includes(RUNTIME_CONFIG_GLOBAL_KEY));
      assert.ok(!(await render(env, 'opengame-topic.example.com')).includes(RUNTIME_CONFIG_GLOBAL_KEY));
    }
    assert.ok(!(await render('production', 'apps.open-design.ai.example.com')).includes(TEST_DSN));
    assert.ok(!(await render('test', 'apps.example.com', 'cloud', TEST_DSN)).includes(RUNTIME_CONFIG_GLOBAL_KEY));
    const hosted = await render('production', 'apps.open-design.ai', 'cloud', LOOPBACK_DSN);
    assert.ok(hosted.includes(TEST_DSN) && !hosted.includes(LOOPBACK_DSN) && !hosted.includes('operator@version'));
    for (const mode of ['cloud', 'local', 'hybrid']) {
      const own = await render('staging', 'apps.example.com', mode, LOOPBACK_DSN);
      assert.ok(own.includes(LOOPBACK_DSN) && !own.includes(TEST_DSN));
      assert.ok(own.includes('"environment":"staging"') && own.includes('"release":"operator@version"'));
    }
    build('https://operator@sentry.example.invalid/99');
    const preferred = await render('staging', 'apps.example.com', 'cloud', LOOPBACK_DSN);
    assert.ok(preferred.includes(LOOPBACK_DSN) && !preferred.includes('sentry.example.invalid/99'));
    build(LOOPBACK_DSN);
    const custom = await render('staging', 'apps.example.com', 'local');
    assert.ok(custom.includes(LOOPBACK_DSN) && custom.includes('"environment":"staging"'));
    build('managed');
    assert.ok((await render('test', 'apps.open-design.' + testDomain)).includes(TEST_DSN));
    assert.ok((await render('test', 'opengame-topic.' + testDomain)).includes(TEST_DSN));
    assert.ok((await render('test', 'opengame-topic.open-design.' + testDomain)).includes(TEST_DSN));
    build('');
    assert.ok(!(await render('production', 'apps.open-design.ai')).includes(RUNTIME_CONFIG_GLOBAL_KEY));
    build(TEST_DSN, 'not-a-sha');
    assert.ok(!(await render('production')).includes(RUNTIME_CONFIG_GLOBAL_KEY));
    build(TEST_DSN);
    assert.ok(!(await render()).includes(RUNTIME_CONFIG_GLOBAL_KEY));
    assert.ok(!(await render('production', 'apps.example.com')).includes(RUNTIME_CONFIG_GLOBAL_KEY));
    assert.ok(!(await render('production', 'apps.open-design.ai', 'local')).includes(RUNTIME_CONFIG_GLOBAL_KEY));
    for (const [env, host, expected] of [
      ['production', 'apps.open-design.ai', 'production'],
      ['test', 'apps.open-design.' + testDomain, 'test'],
      ['test', 'opengame-topic.' + testDomain, 'lane'],
    ]) {
      const html = await render(env, host);
      assert.ok(html.includes(TEST_DSN));
      assert.ok(html.includes('"release":"opengame@aabbcc112233"'));
      assert.ok(html.includes('"environment":"' + expected + '"'));
      assert.ok(html.includes(`"errorSampleRate":${expected === 'production' ? 0.1 : 1}`));
      assert.ok(html.includes('"tracesSampleRate":0'));
      assert.ok(!html.includes('"dist":'));
    }
    build(TEST_DSN, '123456789abc', 'lane');
    const overridden = await render(undefined, 'opengame-topic.' + testDomain);
    assert.ok(overridden.includes('"environment":"lane"'));
    assert.ok(overridden.includes('"release":"opengame@123456789abc"'));

    // Non-managed cloud domains with explicit runtime SENTRY_WEB_DSN (e.g. open-design-all-in-one)
    // still derive the commit SHA release from shared/web-sentry.json instead of falling back to 0.0.1.
    const allInOneApi = createStubApiDeps(root, {
      APP_PRODUCT: 'opengame',
      APP_DEPLOYMENT_MODE: 'cloud',
      APP_PUBLIC_ORIGIN: 'https://open-design-all-in-one.open-design.' + testDomain,
      SENTRY_WEB_DSN: LOOPBACK_DSN,
      SENTRY_ENVIRONMENT: 'test',
    });
    const allInOneHtml = await (await allInOneApi.app.request('/')).text();
    assert.ok(allInOneHtml.includes(LOOPBACK_DSN));
    assert.ok(allInOneHtml.includes('"release":"opengame@123456789abc"'));
    assert.ok(allInOneHtml.includes('"errorSampleRate":1'));
  });

  it('pins the unified open-design-web managed Sentry DSN in deploy/Dockerfile.services (OPEND-8348)', async () => {
    const dockerfile = await readFile('deploy/Dockerfile.services', 'utf8');
    assert.match(
      dockerfile,
      /^ARG MANAGED_WEB_DSN=https:\/\/fbf1a6b5b39198cdf97edb229e50d43e@o4507205453414400\.ingest\.us\.sentry\.io\/4512643265396736$/m,
    );
    assert.doesNotMatch(dockerfile, /4512621233307648/);
  });

  it('injects runtime Sentry config into SPA HTML only when configured and blocks .map in production', async (t) => {
    const runtimeRoot = await mkdtemp(path.join(tmpdir(), 'om-obs-api-'));
    t.after(() => rm(runtimeRoot, { recursive: true, force: true }));

    await mkdir(path.join(runtimeRoot, 'studio/build/editor-assets'), { recursive: true });
    await writeFile(
      path.join(runtimeRoot, 'studio/build/index.html'),
      `<!doctype html><html><head>${RUNTIME_CONFIG_PLACEHOLDER}</head><body><div id="root"></div></body></html>`,
      'utf8',
    );
    await writeFile(path.join(runtimeRoot, 'studio/build/editor-assets/index.js'), 'console.log("ok");', 'utf8');
    await writeFile(path.join(runtimeRoot, 'studio/build/editor-assets/index.js.map'), '{"version":3}', 'utf8');

    // 1. Disabled by default when SENTRY_WEB_DSN is unset
    const disabledApi = createStubApiDeps(runtimeRoot);
    const plainRes = await disabledApi.app.request('/');
    assert.equal(plainRes.status, 200);
    const plainHtml = await plainRes.text();
    assert.ok(plainHtml.includes('<meta name="openmotion-runtime" content="cloud-diskless" data-editor-open="1" data-file-source="query" data-html-community-disabled="1">'));
    assert.equal(await (await disabledApi.app.request('/index.html')).text(), plainHtml);
    assert.ok(!plainHtml.includes(RUNTIME_CONFIG_GLOBAL_KEY));
    assert.ok(!plainHtml.includes(RUNTIME_CONFIG_PLACEHOLDER));

    const projectId = '10000000-0000-4000-8000-000000000001';
    const editorHtml = await (await disabledApi.app.request(`/editor/${projectId}`)).text();
    assert.ok(editorHtml.includes(`href="/api/projects/${projectId}?view=editor"`));
    assert.ok(editorHtml.includes(`href="/api/projects/${projectId}/file-source?path=index.html"`));
    for (const route of ['/explore?project=' + projectId, '/editor/not-an-id', '/editor/' + projectId + '?templates=1']) {
      assert.ok(!(await (await disabledApi.app.request(route)).text()).includes('data-editor-bootstrap'), route);
    }

    // Dev mode allows .map for local debugging
    const devMapRes = await disabledApi.app.request('/editor-assets/index.js.map');
    assert.equal(devMapRes.status, 200);

    // 2. Enabled when SENTRY_WEB_DSN is configured
    const enabledApi = createStubApiDeps(runtimeRoot, {
      SENTRY_WEB_DSN: TEST_DSN,
      SENTRY_ENVIRONMENT: 'staging',
      SENTRY_RELEASE: 'openmotion@test-rel',
      SENTRY_TRACES_SAMPLE_RATE: '0.2',
      PREVIEW_PUBLIC_ORIGIN: 'https://preview.openmotion.example.com',
    });
    const injectedRes = await enabledApi.app.request('/editor/test-route');
    assert.equal(injectedRes.status, 200);
    const injectedHtml = await injectedRes.text();
    assert.ok(injectedHtml.includes(`<script type="application/json" id="${RUNTIME_CONFIG_GLOBAL_KEY}">`));
    assert.ok(injectedHtml.includes(TEST_DSN));
    assert.ok(injectedHtml.includes('"environment":"staging"'));
    assert.ok(injectedHtml.includes('"release":"openmotion@test-rel"'));
    assert.ok(injectedHtml.includes('"previewOrigin":"https://preview.openmotion.example.com"'));

    const unknownInjectedRes = await enabledApi.app.request('/projects/test-route');
    assert.equal(unknownInjectedRes.status, 404);
    assert.ok((await unknownInjectedRes.text()).includes(`<script type="application/json" id="${RUNTIME_CONFIG_GLOBAL_KEY}">`));

    const headRes = await enabledApi.app.request('/', { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get('content-length'), String(Buffer.byteLength(injectedHtml, 'utf8')));
    assert.equal(await headRes.text(), '');

    // 2B. Same-origin PREVIEW_PUBLIC_ORIGIN must NOT inject previewOrigin (would suppress Studio errors)
    const sameOriginApi = createStubApiDeps(runtimeRoot, {
      APP_PUBLIC_ORIGIN: 'https://motion.example.com',
      PREVIEW_PUBLIC_ORIGIN: 'https://motion.example.com',
      SENTRY_WEB_DSN: TEST_DSN,
    });
    const sameOriginHtml = await (await sameOriginApi.app.request('/')).text();
    assert.ok(sameOriginHtml.includes(TEST_DSN));
    assert.ok(!sameOriginHtml.includes('"previewOrigin"'));

    // 3. Production blocks `.map` static responses as defense-in-depth
    const blockedStatic = await serveStaticAsset('/editor-assets/index.js.map', runtimeRoot, false, {
      allowSourcemaps: false,
    });
    assert.equal(blockedStatic, null);

    const allowedJs = await serveStaticAsset('/editor-assets/index.js', runtimeRoot, false, {
      allowSourcemaps: false,
    });
    assert.ok(allowedJs);
    assert.equal(allowedJs.status, 200);

    const prodApi = createStubApiDeps(runtimeRoot, {
      NODE_ENV: 'production',
      ALLOW_INSECURE_DEV_AUTH: 'true',
      SENTRY_WEB_DSN: TEST_DSN,
    });
    const prodMapRes = await prodApi.app.request('/editor-assets/index.js.map');
    assert.equal(prodMapRes.status, 404);
    const prodJsRes = await prodApi.app.request('/editor-assets/index.js');
    assert.equal(prodJsRes.status, 200);

    // 4. Product identity is independent of the optional OpenGame image configuration.
    const ogApi = createStubApiDeps(runtimeRoot, {
      APP_PRODUCT: 'opengame',
      SENTRY_WEB_DSN: TEST_DSN,
    });
    const ogHtml = await (await ogApi.app.request('/')).text();
    assert.ok(ogHtml.includes(TEST_DSN));
    assert.ok(ogHtml.includes(`"release":"opengame@${VERSION}"`), 'expected dynamic opengame Sentry release');
    assert.ok(ogHtml.includes('<script type="application/json" id="__OM_SOURCE_PRODUCT__">"opengame"</script>'), 'expected runtime __OM_SOURCE_PRODUCT__ injection');
  });

  it('validates OTEL_EXPORTER_OTLP_TRACES_ENDPOINT and OTEL_TRACES_SAMPLE_RATE in parseConfig', () => {
    const defaultCfg = parseConfig(baseDevEnv());
    assert.equal(defaultCfg.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT, undefined);
    assert.equal(defaultCfg.OTEL_TRACES_SAMPLE_RATE, 1);

    const configured = parseConfig(
      baseDevEnv({
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:
          'http://otel-collector-opentelemetry-collector.refly-observability.svc:4318/v1/traces',
        OTEL_TRACES_SAMPLE_RATE: '0.5',
      }),
    );
    assert.equal(
      configured.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
      'http://otel-collector-opentelemetry-collector.refly-observability.svc:4318/v1/traces',
    );
    assert.equal(configured.OTEL_TRACES_SAMPLE_RATE, 0.5);

    assert.throws(
      () => parseConfig(baseDevEnv({ OTEL_TRACES_SAMPLE_RATE: '2' })),
      /INVALID_CONFIG/,
    );
  });
});

describe('Cloud Node Lens P0 correlation + P1 OTLP/HTTP JSON traces -> Tempo', () => {
  it('exports SERVER -> CLIENT (Shelf + AMR) -> CONSUMER (BullMQ) OTLP span tree over real HTTP while preserving /metrics and worker-render isolation', async (t) => {
    const receivedBatches: Array<{
      resourceSpans: Array<{
        resource: { attributes: Array<{ key: string; value: Record<string, unknown> }> };
        scopeSpans: Array<{
          spans: Array<{
            traceId: string;
            spanId: string;
            parentSpanId?: string;
            name: string;
            kind: number;
            attributes: Array<{ key: string; value: Record<string, unknown> }>;
            events?: Array<{ name: string; attributes: Array<{ key: string; value: Record<string, unknown> }> }>;
            status: { code: number; message?: string };
          }>;
        }>;
      }>;
    }> = [];

    const collector = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        if (req.method === 'POST' && req.url === '/v1/traces') {
          receivedBatches.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end('{}');
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    await new Promise<void>((resolve) => collector.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise<void>((resolve) => collector.close(() => resolve())));
    const addr = collector.address();
    assert.ok(addr && typeof addr === 'object');
    const collectorUrl = `http://127.0.0.1:${addr.port}/v1/traces`;

    const runtimeRoot = await mkdtemp(path.join(tmpdir(), 'om-lens-otlp-'));
    t.after(() => rm(runtimeRoot, { recursive: true, force: true }));

    const config = parseConfig(
      baseDevEnv({
        APP_PRODUCT: 'opengame',
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: collectorUrl,
        OTEL_TRACES_SAMPLE_RATE: '1',
        SENTRY_ENVIRONMENT: 'test',
        OPENDESIGN_API_URL: 'https://amr.internal.test',
        OPENDESIGN_INTERNAL_API_TOKEN: 'test-internal-tok',
      }),
    );

    const apiLens = createCloudNodeLens({
      role: 'api',
      config,
      version: VERSION,
      otlpOverrides: { flushIntervalMs: 0 },
    });
    const mediaWorkerLens = createCloudNodeLens({
      role: 'worker-media',
      config,
      version: VERSION,
      otlpOverrides: { flushIntervalMs: 0 },
    });
    const renderWorkerLens = createCloudNodeLens({
      role: 'worker-render',
      config,
      version: VERSION,
    });
    t.after(async () => {
      registerGameRequestContextBridge(null);
      await Promise.all([apiLens.shutdown(2000), mediaWorkerLens.shutdown(2000), renderWorkerLens.shutdown(2000)]);
    });

    const logLines: Array<Record<string, unknown>> = [];
    const logger = createLogger({
      level: 'info',
      bindings: { service: 'api', role: 'api' },
      contextProvider: lensLogContextProvider(apiLens),
      sink: (_level, line) => logLines.push(JSON.parse(line) as Record<string, unknown>),
    });

    const { app } = createApiApp({
      config,
      db: {} as unknown as Database,
      storage: {} as unknown as StoragePort,
      queues: {} as unknown as ApiQueuesPort,
      eventBus: {
        publish: async () => {},
        subscribe: () => () => {},
        checkHealth: async () => true,
      } as unknown as ApiEventBusPort,
      runtimeRoot,
      logger,
      lens: apiLens,
      disableWelcomeBootstrap: true,
    });

    const incomingTraceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const incomingParentSpanId = '00f067aa0ba902b7';
    const incomingTraceparent = `00-${incomingTraceId}-${incomingParentSpanId}-01`;

    // 1. /metrics remains 100% functional (Prometheus untouched) and is ignored by OTLP server spans
    const metricsRes = await app.request('http://127.0.0.1:4173/metrics');
    assert.equal(metricsRes.status, 200);
    const metricsBody = await metricsRes.text();
    assert.ok(metricsBody.includes('opengame_http_requests_total'));

    // 2. Normal API request echoes traceparent + x-request-id and injects trace_id/session_id into logs
    const trackingRes = await app.request('/motion-api/tracking', {
      headers: {
        traceparent: incomingTraceparent,
        'X-Tracert-Session-Id': 'sess_e2e_otlp_1',
        'x-request-id': 'req_e2e_otlp_1',
      },
    });
    assert.equal(trackingRes.status, 200);
    const echoedTp = parseTraceparent(trackingRes.headers.get('traceparent'));
    assert.equal(echoedTp?.traceId, incomingTraceId);
    assert.notEqual(echoedTp?.spanId, incomingParentSpanId);
    assert.equal(trackingRes.headers.get('x-request-id'), 'req_e2e_otlp_1');

    const auditLog = logLines.find(
      (entry) => entry.msg === 'HTTP request completed' && entry.method === 'GET' && entry.status === 200,
    );
    assert.ok(auditLog, 'expected structured HTTP request log');
    assert.equal(auditLog.trace_id, incomingTraceId);
    assert.equal(auditLog.span_id, echoedTp?.spanId);
    assert.equal(auditLog.request_id, 'req_e2e_otlp_1');
    assert.equal(auditLog.session_id, 'sess_e2e_otlp_1');

    // 3. Unified Shelf gameServiceFetch (merged with withGameRequestHeaders) + AMR Identity + BullMQ worker carrier
    const shelfCapturedHeaders: Record<string, string> = {};
    const amrCapturedHeaders: Record<string, string> = {};

    const unregisterShelf = registerGameRequestContextBridge({
      fetchImpl: apiLens.createFetch({
        spanNamePrefix: 'shelf',
        fetchImpl: async (_url, init) => {
          new Headers(init?.headers).forEach((v, k) => {
            shelfCapturedHeaders[k.toLowerCase()] = v;
          });
          return new Response('{}', { status: 200 });
        },
      }),
      hasActiveContext: () => Boolean(apiLens.getContext().traceId),
    });
    t.after(unregisterShelf);

    const amrClient = amrIdentityClientFromAppConfig(
      config,
      undefined,
      logger,
      apiLens.createFetch({
        spanNamePrefix: 'amr-identity',
        fetchImpl: async (_url, init) => {
          new Headers(init?.headers).forEach((v, k) => {
            amrCapturedHeaders[k.toLowerCase()] = v;
          });
          return new Response(
            JSON.stringify({
              authUserId: 'amr-u-1',
              appUserId: 'app-u-1',
              accountStatus: 'active',
              workspaces: [
                {
                  externalWorkspaceId: 'amr-ws-1',
                  memberId: 'mem-1',
                  role: 'owner',
                  lifecycleState: 'active',
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        },
      }),
    );
    assert.ok(amrClient);

    let apiParentSpanId = '';
    let queuedPayload: Record<string, unknown> = {};

    await apiLens.withContext(
      {
        traceId: incomingTraceId,
        spanId: '1111111111111111',
        requestId: 'req_downstream_1',
        sessionId: 'sess_e2e_otlp_1',
        userId: 'usr_e2e_1',
      },
      async () => {
        apiParentSpanId = apiLens.getContext().spanId ?? '';
        // Shelf call inside withGameRequestHeaders preserves x-open-design-run-id AND uses Lens child traceparent
        await withGameRequestHeaders(
          new Headers({
            traceparent: incomingTraceparent,
            'x-open-design-run-id': 'od-run-42',
          }),
          async () => {
            await gameServiceFetch('http://shelf.internal/v1/projects/p1');
          },
        );
        await amrClient.lookupIdentity('amr-u-1', { externalWorkspaceId: 'amr-ws-1' });
        const rawJob = {
          jobId: '10000000-0000-4000-8000-000000000010',
          workspaceId: '10000000-0000-4000-8000-000000000011',
          projectId: '10000000-0000-4000-8000-000000000012',
          userId: '10000000-0000-4000-8000-000000000013',
        };
        queuedPayload = attachTraceCarrier(rawJob, apiLens.exportContext());
      },
    );

    const shelfTp = parseTraceparent(shelfCapturedHeaders.traceparent);
    assert.equal(shelfTp?.traceId, incomingTraceId);
    assert.notEqual(shelfTp?.spanId, incomingParentSpanId);
    assert.notEqual(shelfTp?.spanId, apiParentSpanId);
    assert.equal(shelfCapturedHeaders['x-open-design-run-id'], 'od-run-42');
    assert.equal(shelfCapturedHeaders['x-tracert-session-id'], 'sess_e2e_otlp_1');

    const amrTp = parseTraceparent(amrCapturedHeaders.traceparent);
    assert.equal(amrTp?.traceId, incomingTraceId);
    assert.notEqual(amrTp?.spanId, apiParentSpanId);
    assert.equal(amrCapturedHeaders['x-tracert-session-id'], 'sess_e2e_otlp_1');

    // Validate BullMQ payload strips _trace before strict Zod schema check and restores carrier on worker-media
    const { carrier } = extractTraceCarrier(queuedPayload);
    assert.ok(carrier);
    const validatedJob = validateMediaGeneratePayload('generate_media', queuedPayload);
    assert.equal(validatedJob.jobId, '10000000-0000-4000-8000-000000000010');
    assert.equal('_trace' in (validatedJob as Record<string, unknown>), false);

    await mediaWorkerLens.withCarrier(
      carrier,
      async () => {
        const snap = mediaWorkerLens.getContext();
        assert.equal(snap.traceId, incomingTraceId);
        assert.equal(snap.sessionId, 'sess_e2e_otlp_1');
        assert.equal(snap.userId, 'usr_e2e_1');
      },
      { spanName: 'bullmq.media-generate.generate_media' },
    );

    // 4. Unhandled 500 error marks SERVER OTLP span as ERROR with exception event
    const failingApp = createApiApp({
      config,
      db: {} as unknown as Database,
      storage: {} as unknown as StoragePort,
      queues: {} as unknown as ApiQueuesPort,
      eventBus: {
        publish: async () => {},
        subscribe: () => () => {},
        checkHealth: async () => true,
      } as unknown as ApiEventBusPort,
      authStore: {
        findUserById: async () => {
          throw new Error('Synthetic DB failure for OTLP error test');
        },
        findDefaultDevUser: async () => {
          throw new Error('Synthetic DB failure for OTLP error test');
        },
      } as unknown as AuthStore,
      runtimeRoot,
      logger,
      lens: apiLens,
      disableWelcomeBootstrap: true,
    });
    const errRes = await failingApp.app.request('/api/projects', {
      headers: { traceparent: incomingTraceparent },
    });
    assert.equal(errRes.status, 500);

    // 5. worker-render keeps OTLP disabled even though config.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT is set
    await renderWorkerLens.withCarrier(carrier, async () => {}, { spanName: 'bullmq.render-export.export_render' });

    await Promise.all([apiLens.flush({ timeoutMs: 2000 }), mediaWorkerLens.flush({ timeoutMs: 2000 }), renderWorkerLens.flush({ timeoutMs: 2000 })]);

    const allSpans = receivedBatches.flatMap((batch) =>
      batch.resourceSpans.flatMap((rs) => {
        const svc = rs.resource.attributes.find((a) => a.key === 'service.name')?.value.stringValue;
        return rs.scopeSpans.flatMap((ss) => ss.spans.map((span) => ({ service: svc, ...span })));
      }),
    );

    // Zero spans from /metrics and zero spans from isolated worker-render
    assert.equal(allSpans.some((s) => s.name.includes('/metrics')), false);
    assert.equal(allSpans.some((s) => s.service === 'opengame-worker-render'), false);

    // API SERVER span for /motion-api/tracking
    const trackingServerSpan = allSpans.find((s) => s.service === 'opengame-api' && s.name === 'GET /motion-api/tracking');
    assert.ok(trackingServerSpan, 'expected API SERVER OTLP span');
    assert.equal(trackingServerSpan.kind, 2);
    assert.equal(trackingServerSpan.traceId, incomingTraceId);
    assert.equal(trackingServerSpan.parentSpanId, incomingParentSpanId);

    // Shelf CLIENT span + AMR CLIENT span
    const shelfClientSpan = allSpans.find((s) => s.service === 'opengame-api' && s.name === 'shelf GET');
    assert.ok(shelfClientSpan, 'expected Shelf CLIENT OTLP span');
    assert.equal(shelfClientSpan.kind, 3);
    assert.equal(shelfClientSpan.parentSpanId, apiParentSpanId);
    assert.equal(shelfClientSpan.spanId, shelfTp?.spanId);

    const amrClientSpan = allSpans.find((s) => s.service === 'opengame-api' && s.name === 'amr-identity GET');
    assert.ok(amrClientSpan, 'expected AMR Identity CLIENT OTLP span');
    assert.equal(amrClientSpan.kind, 3);
    assert.equal(amrClientSpan.parentSpanId, apiParentSpanId);
    assert.equal(amrClientSpan.spanId, amrTp?.spanId);

    // Worker CONSUMER span parented to API span
    const workerConsumerSpan = allSpans.find(
      (s) => s.service === 'opengame-worker-media' && s.name === 'bullmq.media-generate.generate_media',
    );
    assert.ok(workerConsumerSpan, 'expected Worker CONSUMER OTLP span');
    assert.equal(workerConsumerSpan.kind, 5);
    assert.equal(workerConsumerSpan.traceId, incomingTraceId);
    assert.equal(workerConsumerSpan.parentSpanId, apiParentSpanId);

    // API 500 error span recorded exception + ERROR status
    const errorServerSpan = allSpans.find((s) => s.service === 'opengame-api' && s.name === 'GET /api/projects');
    assert.ok(errorServerSpan, 'expected failing API SERVER OTLP span');
    assert.equal(errorServerSpan.status.code, 2);
    assert.equal(errorServerSpan.events?.some((e) => e.name === 'exception'), true);
  });

  it('reproduces all OpenGame Sentry redaction, preview-drop, and tightened 15-error session cap rules via pinned @powerformer/lens sentryPlugin', async (t) => {
    resetBrowserObservabilityForTests();
    t.after(() => resetBrowserObservabilityForTests());

    const capturedInit: { options: Record<string, unknown> | null } = { options: null };
    const fakeSdk: SentryBrowserSdkLike = {
      init: ((opts: Record<string, unknown>) => {
        capturedInit.options = opts;
      }) as unknown as SentryBrowserSdkLike['init'],
      browserTracingIntegration: (() => ({ name: 'BrowserTracing' })) as unknown as SentryBrowserSdkLike['browserTracingIntegration'],
      captureException: () => 'evt-1',
      captureReactException: () => 'evt-2',
      reactErrorHandler: () => () => {},
      setUser: () => {},
      setTag: () => {},
      setContext: () => {},
      addBreadcrumb: () => {},
      flush: async () => true,
      metrics: { distribution: () => {} } as unknown as SentryBrowserSdkLike['metrics'],
    };

    const ok = initBrowserObservability({
      config: {
        dsn: TEST_DSN,
        environment: 'test',
        tracesSampleRate: 0.1,
        previewOrigin: 'https://preview.games.test',
      },
      sdk: fakeSdk,
    });
    assert.equal(ok, true);
    assert.ok(capturedInit.options, 'expected Sentry.init to be called');

    const beforeSend = capturedInit.options.beforeSend as (event: Record<string, unknown>, hint?: unknown) => Record<string, unknown> | null;
    const beforeSendTransaction = capturedInit.options.beforeSendTransaction as (event: Record<string, unknown>) => Record<string, unknown> | null;
    const beforeBreadcrumb = capturedInit.options.beforeBreadcrumb as (crumb: Record<string, unknown>) => Record<string, unknown> | null;
    assert.equal(typeof beforeSend, 'function');
    assert.equal(typeof beforeSendTransaction, 'function');
    assert.equal(typeof beforeBreadcrumb, 'function');

    // Drop auth details before quota accounting. Keep testing URL redaction on other routes.
    for (const url of [
      'https://app.example.test/auth/callback', 'https://app.example.test/studio/auth/session',
      'https://id.example.test/api/auth/sign-in/email',
    ]) {
      assert.equal(beforeSend({ request: { url } }), null);
      assert.equal(beforeSend({ extra: { url } }), null);
      assert.equal(beforeBreadcrumb({ category: 'fetch', data: { url } }), null);
    }

    // 1. Scrubs om_pt_/om_pl_ preview credentials, preview_token, X-Amz-Signature, and OAuth code/state
    const scrubbed = beforeSend({
      message: `Leak om_pt_abc123.def456 and om_pl_${'x'.repeat(43)}`,
      request: {
        url: 'https://app.example.test/integration/callback?next=/auth/session&code=secret_code&state=secret_state&preview_token=tok1&X-Amz-Signature=sig123',
      },
    });
    assert.ok(scrubbed);
    assert.equal(String(scrubbed.message).includes('om_pt_abc123'), false);
    assert.equal(String(scrubbed.message).includes(`om_pl_${'x'.repeat(43)}`), false);
    const reqUrl = String((scrubbed.request as { url?: string })?.url ?? '');
    assert.equal(reqUrl.includes('secret_code'), false);
    assert.equal(reqUrl.includes('secret_state'), false);
    assert.equal(reqUrl.includes('tok1'), false);
    assert.equal(reqUrl.includes('sig123'), false);

    // 2. Scrubs sensitive query params on breadcrumbs and drops /t/events breadcrumbs
    const crumb = beforeBreadcrumb({
      category: 'fetch',
      data: { url: 'https://app.open-design.ai/api/foo?next=/auth/session&preview_token=pt_secret&X-Amz-Signature=abc' },
    });
    assert.ok(crumb);
    const crumbUrl = String((crumb.data as { url?: string })?.url ?? '');
    assert.equal(crumbUrl.includes('pt_secret'), false);
    assert.equal(crumbUrl.includes('abc'), false);
    assert.equal(beforeBreadcrumb({ category: 'fetch', data: { url: 'https://tracert-analytics.com/t/events' } }), null);

    // 3. Drops /api/projects/*/preview events and transactions
    assert.equal(
      beforeSend({
        request: { url: 'https://app.open-design.ai/api/projects/p1/preview/index.html?preview_token=secret' },
      }),
      null,
    );
    assert.equal(
      beforeSendTransaction({
        request: { url: 'https://app.open-design.ai/api/projects/p1/preview/index.html' },
      }),
      null,
    );
    assert.equal(
      beforeSendTransaction({
        request: { url: 'https://preview.games.test/index.html' },
      }),
      null,
    );

    // 4. Enforces tightened 15-error per-session cap (1 error already accepted above -> 14 more accepted, 16th dropped)
    for (let i = 0; i < DEFAULT_MAX_ERRORS_PER_SESSION - 1; i++) {
      assert.notEqual(beforeSend({ message: `err-${i}` }), null, `expected error ${i + 2} to be allowed`);
    }
    assert.equal(beforeSend({ message: 'err-overflow' }), null);
  });

  it('OpenDesignModelGateway emits child CLIENT traceparent to internal API and never leaks correlation headers onto presigned S3 PUTs', async (t) => {
    const exportedSpans: Array<{ name: string; spanId: string; parentSpanId?: string; traceId: string }> = [];
    const lens = createCloudNodeLens({
      role: 'api',
      config: parseConfig(
        baseDevEnv({
          APP_PRODUCT: 'opengame',
          OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces',
          OTEL_TRACES_SAMPLE_RATE: '1',
        }),
      ),
      version: VERSION,
      otlpOverrides: {
        flushIntervalMs: 0,
        fetchImpl: async (_url, init) => {
          const payload = JSON.parse(String(init?.body ?? '{}')) as {
            resourceSpans?: Array<{ scopeSpans?: Array<{ spans?: Array<{ name: string; spanId: string; parentSpanId?: string; traceId: string }> }> }>;
          };
          for (const rs of payload.resourceSpans ?? []) {
            for (const ss of rs.scopeSpans ?? []) {
              exportedSpans.push(...(ss.spans ?? []));
            }
          }
          return new Response('{}', { status: 200 });
        },
      },
    });
    t.after(() => lens.shutdown(1000));

    const recordedCalls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
    const baseFetcher: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });
      recordedCalls.push({ url, method: init?.method ?? 'GET', headers });
      if (url.endsWith('/api/v1/media/uploads')) {
        return Response.json({
          asset_id: 'asset_123',
          upload_url: 'https://r2-presigned.example.invalid/bucket/obj?X-Amz-Signature=deadbeef',
        });
      }
      if (url.startsWith('https://r2-presigned.example.invalid/')) {
        return new Response(null, { status: 200 });
      }
      if (url.endsWith('/commit')) {
        return Response.json({ status: 'ready' });
      }
      return new Response('not found', { status: 404 });
    };

    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr.internal.test',
      linkUrl: 'https://link.internal.test',
      internalToken: 'tok-internal',
      fetcher: baseFetcher,
      wrapFetcher: (base, targets) =>
        lens.createFetch({
          fetchImpl: base as typeof fetch,
          targets,
          spanNamePrefix: 'opendesign-gateway',
        }),
    });

    const parentTraceId = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const parentSpanId = '1234567890abcdef';
    await lens.withContext(
      {
        traceId: parentTraceId,
        spanId: parentSpanId,
        requestId: 'req_gw_1',
        sessionId: 'sess_gw_1',
        anonymousId: 'anon_gw_1',
      },
      async () => {
        const uploaded = await gateway.uploadReference(
          { workspaceId: 'ws-1', externalWorkspaceId: 'ext-ws-1', externalUserId: 'ext-u-1' },
          { bytes: Buffer.from('hello'), mimeType: 'image/png', idempotencyKey: 'idem-1' },
        );
        assert.equal(uploaded.remoteAssetId, 'asset_123');
      },
    );
    await lens.flush({ timeoutMs: 2000 });

    const createCall = recordedCalls.find((c) => c.url.endsWith('/api/v1/media/uploads'));
    const putCall = recordedCalls.find((c) => c.url.startsWith('https://r2-presigned.example.invalid/'));
    const commitCall = recordedCalls.find((c) => c.url.endsWith('/commit'));
    assert.ok(createCall && putCall && commitCall);

    // Internal gateway POST receives a NEW child CLIENT spanId (NOT the parent spanId) matching exported OTLP CLIENT spans
    const createTp = parseTraceparent(createCall.headers.traceparent);
    assert.equal(createTp?.traceId, parentTraceId);
    assert.notEqual(createTp?.spanId, parentSpanId);
    assert.equal(createCall.headers['x-tracert-session-id'], 'sess_gw_1');

    const matchingClientSpan = exportedSpans.find(
      (s) => s.spanId === createTp?.spanId && s.parentSpanId === parentSpanId,
    );
    assert.ok(matchingClientSpan, 'expected downstream traceparent spanId to match exported CLIENT OTLP span');

    // External presigned S3/R2 PUT must carry ZERO correlation or auth headers
    assert.equal(putCall.headers.traceparent, undefined);
    assert.equal(putCall.headers['x-request-id'], undefined);
    assert.equal(putCall.headers['x-tracert-session-id'], undefined);
    assert.equal(putCall.headers['x-tracert-anonymous-id'], undefined);
    assert.equal(putCall.headers.authorization, undefined);
  });

  it('handles empty OTEL_TRACES_SAMPLE_RATE, preserves optional tracert.scopeId, derives product service name, and logs rate-limited OTLP export warnings', async (t) => {
    // 1. Empty string OTEL_TRACES_SAMPLE_RATE falls back to default 1 (never coerced to 0)
    const parsedCfg = parseConfig(
      baseDevEnv({
        APP_PRODUCT: 'openmotion',
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces',
        OTEL_TRACES_SAMPLE_RATE: '',
      }),
    );
    assert.equal(parsedCfg.OTEL_TRACES_SAMPLE_RATE, 1);

    // 2. buildBrowserTrackingRuntimeConfig preserves optional scopeId cleanly (typechecked)
    const runtimeWithScope = buildBrowserTrackingRuntimeConfig({
      posthogEnabled: false,
      tracert: { spmA: 1, environment: 'test', scopeId: 'opengame' },
    });
    assert.equal(runtimeWithScope.tracert?.scopeId, 'opengame');
    const runtimeWithoutScope = buildBrowserTrackingRuntimeConfig({
      posthogEnabled: false,
      tracert: { spmA: 1, environment: 'test' },
    });
    assert.equal(runtimeWithoutScope.tracert?.scopeId, undefined);

    // 3. Lazy getLogger surfaces rate-limited warnings on OTLP export failure & respects APP_PRODUCT
    const warnings: Array<{ msg: string; fields?: Record<string, unknown> }> = [];
    let lazyLogger: { warn: (msg: string, fields?: Record<string, unknown>) => void } | undefined;
    const lens = createCloudNodeLens({
      role: 'api',
      config: parsedCfg,
      version: VERSION,
      getLogger: () => lazyLogger,
      otlpErrorLogIntervalMs: 60_000,
      otlpOverrides: {
        flushIntervalMs: 0,
        fetchImpl: async () => new Response('collector down', { status: 503 }),
      },
    });
    t.after(() => lens.shutdown(1000));
    lazyLogger = {
      warn(msg, fields) {
        warnings.push({ msg, fields });
      },
    };

    assert.equal(lens.getContext().scopeId, 'openmotion');
    await lens.withContext({ traceId: 'cccccccccccccccccccccccccccccccc' }, async () => {
      await lens.startSpan('test.op', async () => {});
    });
    await lens.flush({ timeoutMs: 2000 });
    await lens.withContext({ traceId: 'dddddddddddddddddddddddddddddddd' }, async () => {
      await lens.startSpan('test.op.2', async () => {});
    });
    await lens.flush({ timeoutMs: 2000 });

    // Second failure within the 60s window is suppressed (rate-limited)
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0]?.msg, 'OTLP trace export failed');
  });

  it('promotes browser -00 traceparent when Sentry performance is disabled (NO_SPAN & IN_SPAN) while respecting S2S -00 and exporting OTLP spans', async (t) => {
    const tid = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const sid = '1111111111111111';
    const tpUnsampled = `00-${tid}-${sid}-00`;

    // 1. Browser NO_SPAN deferred sentry-trace (same traceId + spanId, no -0/-1 flag) -> promoted to -01
    assert.equal(
      promoteSentryDisabledTraceparent(tpUnsampled, `${tid}-${sid}`, undefined, 1),
      `00-${tid}-${sid}-01`,
    );
    // 1b. Intermediate service keeping browser traceId + deferred sentry-trace with its own spanId -> stays unsampled
    assert.equal(
      promoteSentryDisabledTraceparent(tpUnsampled, `${tid}-2222222222222222`, undefined, 1),
      undefined,
    );
    assert.equal(
      promoteSentryDisabledTraceparent(
        tpUnsampled,
        `${tid}-2222222222222222-0`,
        'sentry-environment=production,sentry-sampled=false,sentry-sample_rate=0',
        1,
      ),
      undefined,
    );
    // 2. Browser IN_SPAN with tracesSampleRate=0 (`-0` + baggage `sentry-sample_rate=0`) -> promoted to -01
    assert.equal(
      promoteSentryDisabledTraceparent(
        tpUnsampled,
        `${tid}-${sid}-0`,
        `sentry-environment=production,sentry-sampled=false,sentry-sample_rate=0`,
        1,
      ),
      `00-${tid}-${sid}-01`,
    );
    // 3. Fractional backend OTLP sampleRate respected deterministically
    assert.equal(
      promoteSentryDisabledTraceparent(tpUnsampled, `${tid}-${sid}`, undefined, 0.1, () => 0.05),
      `00-${tid}-${sid}-01`,
    );
    assert.equal(
      promoteSentryDisabledTraceparent(tpUnsampled, `${tid}-${sid}`, undefined, 0.1, () => 0.5),
      undefined,
    );
    // 4. Deliberate S2S -00 (no sentry-trace) and non-zero browser sample_rate=0.1 stay unsampled
    assert.equal(promoteSentryDisabledTraceparent(tpUnsampled, undefined, undefined, 1), undefined);
    assert.equal(
      promoteSentryDisabledTraceparent(tpUnsampled, `${tid}-${sid}-0`, 'sentry-sample_rate=0.1', 1),
      undefined,
    );
    // 5. Mismatched traceId in sentry-trace is ignored
    assert.equal(
      promoteSentryDisabledTraceparent(tpUnsampled, `${'b'.repeat(32)}-${sid}`, undefined, 1),
      undefined,
    );

    // End-to-end Hono middleware exports backend Tempo OTLP span with exact browser traceId
    const exportedSpans: Array<{ traceId: string; parentSpanId?: string; name: string }> = [];
    const lens = createCloudNodeLens({
      role: 'api',
      config: parseConfig(
        baseDevEnv({
          APP_PRODUCT: 'opengame',
          OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://127.0.0.1:4318/v1/traces',
          OTEL_TRACES_SAMPLE_RATE: '1',
        }),
      ),
      version: VERSION,
      otlpOverrides: {
        flushIntervalMs: 0,
        fetchImpl: async (_url, init) => {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            resourceSpans?: Array<{ scopeSpans?: Array<{ spans?: Array<{ traceId: string; parentSpanId?: string; name: string }> }> }>;
          };
          for (const rs of body.resourceSpans ?? []) {
            for (const ss of rs.scopeSpans ?? []) {
              exportedSpans.push(...(ss.spans ?? []));
            }
          }
          return new Response('{}', { status: 200 });
        },
      },
    });
    t.after(() => lens.shutdown(1000));

    const { Hono } = await import('hono');
    const app = new Hono();
    app.use('*', lens.honoMiddleware());
    app.get('/api/ping', (c) => c.json({ ok: true }));

    // Browser Sentry tracesSampleRate=0 request -> exported to OTLP with original browser traceId
    const resBrowser = await app.request('/api/ping', {
      headers: {
        traceparent: tpUnsampled,
        'sentry-trace': `${tid}-${sid}-0`,
        baggage: 'sentry-environment=production,sentry-sample_rate=0',
      },
    });
    assert.equal(resBrowser.status, 200);
    assert.match(resBrowser.headers.get('traceparent') ?? '', new RegExp(`^00-${tid}-[0-9a-f]{16}-01$`));

    // S2S unsampled request (no sentry-trace) -> stays -00 and is NOT exported
    const s2sTid = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
    const resS2s = await app.request('/api/ping', {
      headers: { traceparent: `00-${s2sTid}-${sid}-00` },
    });
    assert.equal(resS2s.status, 200);
    assert.match(resS2s.headers.get('traceparent') ?? '', new RegExp(`^00-${s2sTid}-[0-9a-f]{16}-00$`));

    await lens.flush({ timeoutMs: 2000 });
    assert.equal(exportedSpans.filter((s) => s.traceId === tid).length, 1);
    assert.equal(exportedSpans.filter((s) => s.traceId === s2sTid).length, 0);
  });
});
