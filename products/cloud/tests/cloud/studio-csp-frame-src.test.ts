import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { DESIGN_RUNNER_PATH, INTERACTIVE_PREVIEW_POLICY } from '../../shared/design-preview-runner.ts';
import { COMMUNITY_MORE_GAMES, CURATED_COMMUNITY_SHOWCASE } from '../../shared/community-games.ts';
import { motionGuidePreviewUrl } from '../../shared/template-motion-guide-document.ts';
import { EXTERNAL_PLAYABLE_PROVIDER_HOSTS } from '../../shared/external-playable-feed.ts';
import { InMemoryAuthCache, InMemoryAuthStore } from '../../src/auth/index.ts';
import { buildStudioDocumentSecurityHeaders, createApiApp } from '../../src/entrypoints/api.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { normalizeStrictHttpsCspOrigin, parseStudioCspExtraFrameOrigins } from '../../src/infra/studio-csp.ts';

function parseFrameSrcTokens(csp: string): string[] {
  const directive = csp.split(';').map((part) => part.trim()).find((part) => part.startsWith('frame-src '));
  assert.ok(directive, `Missing frame-src directive in CSP: ${csp}`);
  return directive.slice('frame-src '.length).split(/\s+/).filter(Boolean);
}

function makeConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({
    NODE_ENV: 'test', WORKER_ROLE: 'api', APP_PUBLIC_ORIGIN: 'https://app.open-design.ai',
    PREVIEW_PUBLIC_ORIGIN: 'https://preview.open-design.ai', AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion', REDIS_URL: 'redis://127.0.0.1:6379',
    ...overrides,
  });
}

describe('Studio document CSP frame-src allowlist', () => {
  it('allows the silent sign-in issuer only in frame-src for active OIDC configurations', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'om-oidc-csp-'));
    try {
      const build = path.join(root, 'studio', 'build');
      await mkdir(build, { recursive: true });
      await writeFile(path.join(build, 'index.html'), '<!doctype html><html><head></head><body>studio</body></html>');
      for (const [mode, issuer, enforce] of [
        ['oidc', 'https://test-id.example.org:8443/oidc', true],
        ['oidc', 'https://id.example.org/', false],
        ['dev', 'https://unused.example.org/', true],
      ] as const) {
        const { app } = createApiApp({
          config: makeConfig({
            AUTH_MODE: mode, OIDC_ISSUER: issuer, OIDC_CLIENT_ID: 'studio', SESSION_SECRET: 'x'.repeat(32),
            STUDIO_CSP_ENFORCE: String(enforce), STUDIO_CSP_EXTRA_FRAME_ORIGINS: 'https://partner.example.org',
          }),
          logger: createLogger({ sink: () => {} }),
          db: {} as never, storage: {} as never, queues: {} as never, eventBus: {} as never,
          authStore: new InMemoryAuthStore(), authCache: new InMemoryAuthCache(), disableWelcomeBootstrap: true, runtimeRoot: root,
        });
        const res = await app.request('https://app.open-design.ai/');
        assert.equal(res.status, 200);
        const csp = res.headers.get(enforce ? 'content-security-policy' : 'content-security-policy-report-only')!;
        const frames = parseFrameSrcTokens(csp);
        const origin = new URL(issuer).origin;
        assert.equal(frames.includes(origin), mode === 'oidc');
        assert.ok(frames.includes('https://partner.example.org'));
        assert.ok(!csp.replace(/frame-src [^;]+/, '').includes(origin));
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('derives default embeddable community and external playable origins while excluding non-embeddable entries', () => {
    const headers = buildStudioDocumentSecurityHeaders({ previewOrigin: 'https://preview.open-design.ai' });
    assert.equal(headers['Content-Security-Policy'], "frame-ancestors 'none'");
    assert.equal(headers['X-Frame-Options'], 'DENY');
    const csp = headers['Content-Security-Policy-Report-Only'];
    assert.ok(csp, 'Expected Content-Security-Policy-Report-Only header');
    const tokens = parseFrameSrcTokens(csp);
    assert.equal(new Set(tokens).size, tokens.length, 'frame-src tokens must be deduplicated');

    for (const required of [
      "'self'", 'blob:', 'https://accounts.google.com/gsi/', 'https://preview.open-design.ai',
      'https://littleprince.dev', 'https://bridge-mind.github.io', 'https://voxel-musou.vercel.app',
      'https://www.onlinegames.io', 'https://onlinegames.io', 'https://playgama.com',
      'https://sausi-7.github.io', 'https://html5.gamedistribution.com', 'https://play.famobi.com',
    ]) assert.ok(tokens.includes(required), `Expected ${required} in frame-src`);
    for (const hosts of Object.values(EXTERNAL_PLAYABLE_PROVIDER_HOSTS)) {
      for (const host of hosts.embed) assert.ok(tokens.includes(`https://${host}`));
    }
    for (const excluded of ['https://img.gamedistribution.com', 'https://img.cdn.famobi.com', 'https://claude.ai', 'https://tesana.com']) {
      assert.ok(!tokens.includes(excluded), `Expected ${excluded} excluded from frame-src`);
    }
    for (const entry of [...CURATED_COMMUNITY_SHOWCASE, ...COMMUNITY_MORE_GAMES]) {
      if (entry.embeddable !== true) assert.ok(!tokens.includes(new URL(entry.url).origin));
    }
  });

  it('enforces the same allowlist without widening sources and reports to the same-origin endpoint', () => {
    const options = { appOrigin: 'https://app.open-design.ai', previewOrigin: 'https://preview.open-design.ai' };
    const reporting = buildStudioDocumentSecurityHeaders(options);
    const enforcing = buildStudioDocumentSecurityHeaders({ ...options, enforce: true });
    assert.equal(enforcing['Content-Security-Policy'], reporting['Content-Security-Policy-Report-Only']);
    assert.equal(enforcing['Content-Security-Policy-Report-Only'], undefined);
    assert.equal(enforcing['X-Frame-Options'], 'DENY');
    assert.match(enforcing['Content-Security-Policy']!, /frame-ancestors 'none'/);
    assert.match(enforcing['Content-Security-Policy']!, /report-uri \/api\/security\/csp-report/);
    assert.match(enforcing['Content-Security-Policy']!, /report-to studio-csp/);
    assert.equal(enforcing['Reporting-Endpoints'], 'studio-csp="https://app.open-design.ai/api/security/csp-report"');
    const sources = enforcing['Content-Security-Policy']!.split('; ').map(part => part.split(' '));
    const scripts = sources.find(([directive]) => directive === 'script-src')!.slice(1);
    assert.deepEqual(scripts, ["'self'", "'wasm-unsafe-eval'", 'https://accounts.google.com/gsi/client', 'https://static.cloudflareinsights.com/beacon.min.js', 'https://static.cloudflareinsights.com/beacon.min.js/']);
    assert.ok(scripts.includes("'wasm-unsafe-eval'"), 'Local 3D preview decoders require Wasm compilation');
    assert.ok(!scripts.includes("'unsafe-eval'"), 'JavaScript eval must remain blocked');
    const connections = sources.find(([directive]) => directive === 'connect-src')!.slice(1);
    assert.ok(connections.includes("'self'"), 'Automatically injected Web Analytics posts to same-origin /cdn-cgi/rum');
    assert.ok(connections.includes('blob:'), 'Local model previews fetch validated blob URLs');
    assert.deepEqual(connections, [
      "'self'", 'blob:', 'https://accounts.google.com/gsi/', 'http://127.0.0.1:*',
      'http://localhost:*', 'https:', 'wss:', options.previewOrigin,
    ], 'No other connection sources are added');
    assert.ok(!scripts.some(source => source.includes('*')), 'No wildcard script host is introduced');

  });

  it('frames isolated previews and the Prism file fallback without trusting their scripts, styles or bases in Studio', async () => {
    const previewOrigin = 'https://preview.open-design.ai';
    const csp = buildStudioDocumentSecurityHeaders({ previewOrigin, enforce: true })['Content-Security-Policy']!;
    const frames = parseFrameSrcTokens(csp);
    assert.ok(frames.includes(previewOrigin));
    assert.ok(frames.includes('https://r.open-design.ai/files/'));
    assert.ok(!frames.includes('https://r.open-design.ai'));
    assert.ok(csp.split('; ').includes("base-uri 'self'"));
    for (const directive of csp.split('; ').filter(part => /^(script|style)-src /.test(part))) {
      assert.doesNotMatch(directive, /preview\.open-design|r\.open-design|fonts\.googleapis|'unsafe-eval'/);
    }

    const { app } = createApiApp({
      config: makeConfig({ STUDIO_CSP_ENFORCE: 'true' }), logger: createLogger({ level: 'error' }),
      db: {} as never, storage: {} as never, queues: {} as never, eventBus: {} as never,
      authStore: new InMemoryAuthStore(), authCache: new InMemoryAuthCache(), disableWelcomeBootstrap: true,
    });
    const path = new URL(motionGuidePreviewUrl(previewOrigin, 'a'.repeat(64)));
    assert.equal((await app.request(motionGuidePreviewUrl(previewOrigin, 'invalid'))).status, 400);
    const response = await app.request(path.href);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type')!, /^text\/html/);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(response.headers.get('set-cookie'), null);
    const policy = response.headers.get('content-security-policy')!;
    assert.match(policy, /sandbox allow-scripts;/);
    assert.match(policy, /frame-ancestors https:\/\/app\.open-design\.ai/);
    assert.doesNotMatch(policy, /allow-same-origin|'unsafe-eval'/);
    for (const directive of ['base-uri', 'script-src', 'style-src', 'frame-src']) {
      assert.ok(policy.split('; ').some(part => part.startsWith(directive + ' ') && part.includes('https://r.open-design.ai')));
    }
    assert.equal((await app.request(path.href, { method: 'POST' })).status, 403);
    assert.notEqual((await app.request(motionGuidePreviewUrl('https://app.open-design.ai', 'a'.repeat(64)))).status, 200);
  });

  it('accepts one design document port only from the embedding Studio on the isolated host', async () => {
    const studio = 'https://app.open-design.ai';
    const merged = 'https://merged.example.org';
    const preview = 'https://preview.open-design.ai';
    const { app } = createApiApp({
      config: makeConfig({ APP_MERGED_SITE_ORIGIN: merged }), logger: createLogger({ level: 'error' }),
      db: {} as never, storage: {} as never, queues: {} as never, eventBus: {} as never,
      authStore: new InMemoryAuthStore(), authCache: new InMemoryAuthCache(), disableWelcomeBootstrap: true,
    });
    const url = preview + DESIGN_RUNNER_PATH;
    const response = await app.request(url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-security-policy'),
      `sandbox allow-scripts; ${INTERACTIVE_PREVIEW_POLICY}; frame-ancestors ${studio} ${merged}`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal((await app.request(url, { method: 'POST' })).status, 403);
    assert.equal(await (await app.request(url, { method: 'HEAD' })).text(), '');
    assert.notEqual((await app.request(studio + DESIGN_RUNNER_PATH)).status, 200);

    const script = (await response.text()).match(/<script>([\s\S]+)<\/script>/)![1]!;
    for (const origin of [studio, merged]) {
      const announced: object[] = [];
      const parent = { postMessage: (value: object) => announced.push(value) };
      const messages: string[] = [];
      const writes: string[] = [];
      const port = {
        postMessage: (value: string) => messages.push(value),
        onmessage: null as null | ((event: { data: string }) => void),
      };
      const listeners = new Map<string, (event: object) => void>();
      runInNewContext(script, {
        parent, window: {}, location: { hash: '#frame-id', href: url + '#frame-id' },
        history: { replaceState: (_state: null, _title: string, href: string) => assert.equal(href, url) },
        addEventListener: listeners.set.bind(listeners), removeEventListener: listeners.delete.bind(listeners),
        document: { open() {}, write: (value: string) => writes.push(value), close() {} },
      });
      assert.deepEqual(JSON.parse(JSON.stringify(announced)), [{ type: 'od:preview-runner', id: 'frame-id' }]);
      const connect = (source: object, sender: string) => listeners.get('message')?.({
        source, origin: sender, data: 'od:preview-connect', ports: [port],
      });
      connect(parent, 'null');
      connect(parent, 'https://untrusted.example.org');
      connect({}, origin);
      assert.equal(port.onmessage, null);
      assert.deepEqual(messages, []);
      connect(parent, origin);
      connect(parent, origin);
      assert.deepEqual(messages, ['frame-id']);
      const deliver = (data: string) => port.onmessage?.({ data });
      deliver('first');
      deliver('second');
      assert.deepEqual(writes, ['first']);
    }
  });

  it('allows only the exact Turnstile origin for enabled, enforcing embedded-auth documents', () => {
    const origin = 'https://challenges.cloudflare.com';
    const baseline = buildStudioDocumentSecurityHeaders({ enforce: true })['Content-Security-Policy']!;
    const enabled = buildStudioDocumentSecurityHeaders({ enforce: true, embeddedAuth: true })['Content-Security-Policy']!;
    const reportOnly = buildStudioDocumentSecurityHeaders({ embeddedAuth: true })['Content-Security-Policy-Report-Only']!;
    assert.ok(!baseline.includes(origin));
    assert.ok(!reportOnly.includes(origin));
    const parse = (csp: string) => new Map(csp.split('; ').map(part => {
      const [directive, ...sources] = part.split(' ');
      return [directive!, sources];
    }));
    for (const [directive, sources] of parse(enabled)) {
      const previous = parse(baseline).get(directive)!;
      assert.deepEqual(sources.filter(source => source !== origin), previous);
      assert.equal(sources.includes(origin), ['script-src', 'frame-src', 'connect-src'].includes(directive));
    }
  });

  it('requires HTTPS app, preview and publication with distinct hostnames from the app', () => {
    assert.equal(makeConfig({ STUDIO_CSP_ENFORCE: 'true' }).STUDIO_CSP_ENFORCE, true);
    for (const overrides of [
      { PREVIEW_PUBLIC_ORIGIN: undefined },
      { PREVIEW_PUBLIC_ORIGIN: 'http://preview.open-design.ai' },
      { PREVIEW_PUBLIC_ORIGIN: 'https://app.open-design.ai' },
      { PREVIEW_PUBLIC_ORIGIN: 'https://app.open-design.ai:8443' },
      { WEB_PUBLISH_PUBLIC_ORIGIN: 'https://app.open-design.ai' },
      { WEB_PUBLISH_PUBLIC_ORIGIN: 'https://share.open-design.ai', APP_GAME_PREVIEW_ORIGIN: 'https://app.open-design.ai' },
    ]) {
      assert.throws(() => makeConfig({ ...overrides, STUDIO_CSP_ENFORCE: 'true' }), /STUDIO_CSP_ENFORCE requires HTTPS/);
    }
    assert.equal(makeConfig({ NODE_ENV: 'development', APP_TRACKING_ENV: 'test', APP_DEPLOYMENT_MODE: 'cloud' }).STUDIO_CSP_ENFORCE, true);
    assert.equal(makeConfig({ NODE_ENV: 'development', APP_TRACKING_ENV: 'test', APP_DEPLOYMENT_MODE: 'cloud', STUDIO_CSP_ENFORCE: 'false' }).STUDIO_CSP_ENFORCE, false);
    assert.equal(makeConfig().STUDIO_CSP_ENFORCE, false);
  });

  it('strictly validates and normalizes STUDIO_CSP_EXTRA_FRAME_ORIGINS and ignores unsafe tokens', () => {
    assert.equal(normalizeStrictHttpsCspOrigin('HTTPS://Partner.Example.COM/'), 'https://partner.example.com');
    assert.equal(normalizeStrictHttpsCspOrigin('https://partner.example.com:443'), 'https://partner.example.com');
    assert.equal(normalizeStrictHttpsCspOrigin('https://partner.example.com:8443'), 'https://partner.example.com:8443');
    for (const unsafe of [
      '*', 'https://*.partner.example.com', 'https://%2a.partner.example.com', 'http://insecure.example.com',
      'javascript:alert(1)', 'data:text/html,<h1>x</h1>', 'blob:https://partner.example.com/123',
      'https://user:pass@creds.example.com', 'https://@empty-user.example.com', 'https://path.example.com/game',
      'https://dot.example.com/.', 'https://double.example.com//', 'https://query.example.com?a=1',
      'https://query-empty.example.com?', 'https://hash.example.com#top',
      "https://inject.example.com; script-src 'unsafe-eval'", "'unsafe-inline'", 'partner.example.com',
      'https:missing-slashes.example.com',
    ]) assert.equal(normalizeStrictHttpsCspOrigin(unsafe), null, `Expected unsafe token rejected: ${unsafe}`);

    const rawEnv = [
      'https://partner-a.example.com,', 'HTTPS://Partner-B.Example.COM/', 'https://partner-a.example.com:443',
      'https://partner-c.example.com:8443', '*', 'http://insecure.example.com', 'javascript:alert(1)',
      'data:text/html', 'https://user:pass@creds.example.com', 'https://path.example.com/embed',
    ].join('\n  ');
    const parsed = parseStudioCspExtraFrameOrigins(rawEnv);
    assert.deepEqual(parsed.origins, ['https://partner-a.example.com', 'https://partner-b.example.com', 'https://partner-c.example.com:8443']);
    assert.deepEqual(parsed.rejected, [
      '*', 'http://insecure.example.com', 'javascript:alert(1)', 'data:text/html',
      'https://user:pass@creds.example.com', 'https://path.example.com/embed',
    ]);
    const parsedArray = parseStudioCspExtraFrameOrigins([
      'https://partner-a.example.com', 'data:text/html,hi', "https://bad.example.com; script-src 'unsafe-eval'",
    ]);
    assert.deepEqual(parsedArray.origins, ['https://partner-a.example.com']);
    assert.deepEqual(parsedArray.rejected, ['data:text/html,hi', "https://bad.example.com; script-src 'unsafe-eval'"]);

    const csp = buildStudioDocumentSecurityHeaders({ extraFrameOrigins: rawEnv })['Content-Security-Policy-Report-Only']!;
    const tokens = parseFrameSrcTokens(csp);
    for (const ok of ['https://partner-a.example.com', 'https://partner-b.example.com', 'https://partner-c.example.com:8443']) assert.ok(tokens.includes(ok));
    for (const no of ['*', 'http://insecure.example.com', 'https://creds.example.com', 'https://path.example.com']) assert.ok(!tokens.includes(no));
    assert.doesNotMatch(csp, /javascript:|data:text\/html|'unsafe-eval'/);
  });

  it('serves computed Content-Security-Policy-Report-Only with configured extra origins on the Studio HTML endpoint', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'om-studio-csp-'));
    try {
      await mkdir(path.join(tmpRoot, 'studio', 'build'), { recursive: true });
      await writeFile(path.join(tmpRoot, 'studio', 'build', 'index.html'), '<!doctype html><html><head></head><body>studio</body></html>');
      const warnings: string[] = [];
      const logger = createLogger({ level: 'warn', sink: (level, line) => { if (level === 'warn') warnings.push(line); } });
      const config = makeConfig({
        STUDIO_CSP_EXTRA_FRAME_ORIGINS:
          'https://partner-one.example.com, https://partner-two.example.com:8443, *, http://bad.example.com, https://user:secret@bad.example.com',
      });
      const { app } = createApiApp({
        config, logger, db: {} as never, storage: {} as never, queues: {} as never, eventBus: {} as never,
        authStore: new InMemoryAuthStore(), authCache: new InMemoryAuthCache(), disableWelcomeBootstrap: true, runtimeRoot: tmpRoot,
      });

      assert.equal(warnings.length, 1, 'Expected one startup warning for rejected STUDIO_CSP_EXTRA_FRAME_ORIGINS');
      assert.doesNotMatch(warnings[0]!, /secret/, 'Credentials in rejected origins must be redacted in logs');

      const res = await app.request('/');
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-security-policy'), "frame-ancestors 'none'");
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
      const csp = res.headers.get('content-security-policy-report-only') ?? '';
      const tokens = parseFrameSrcTokens(csp);
      for (const expected of [
        "'self'", 'blob:', 'https://accounts.google.com/gsi/', 'https://preview.open-design.ai',
        'https://littleprince.dev', 'https://playgama.com',
        'https://partner-one.example.com', 'https://partner-two.example.com:8443',
      ]) assert.ok(tokens.includes(expected), `Expected ${expected} in served frame-src`);
      for (const excluded of ['*', 'http://bad.example.com', 'https://bad.example.com', 'https://claude.ai', 'https://tesana.com']) {
        assert.ok(!tokens.includes(excluded), `Expected ${excluded} excluded from served frame-src`);
      }

      const etag = res.headers.get('etag');
      assert.ok(etag);
      const notModified = await app.request('/', { headers: { 'If-None-Match': etag } });
      assert.equal(notModified.status, 304);
      assert.equal(notModified.headers.get('content-security-policy-report-only'), csp);
      assert.equal(notModified.headers.get('x-frame-options'), 'DENY');
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('serves enforced security headers on GET, HEAD and cached document responses and accepts anonymous reports only on the app host', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'om-enforced-csp-'));
    try {
      await mkdir(path.join(root, 'studio', 'build'), { recursive: true });
      await writeFile(path.join(root, 'studio', 'build', 'index.html'), '<!doctype html><html><head></head><body>studio</body></html>');
      const events: string[] = [];
      const { app } = createApiApp({
        config: makeConfig({ STUDIO_CSP_ENFORCE: 'true' }),
        logger: createLogger({ sink: (_, line) => events.push(line) }),
        db: {} as never, storage: {} as never, queues: {} as never, eventBus: {} as never,
        authStore: new InMemoryAuthStore(), authCache: new InMemoryAuthCache(), disableWelcomeBootstrap: true, runtimeRoot: root,
      });
      const res = await app.request('https://app.open-design.ai/');
      assert.equal(res.status, 200);
      const csp = res.headers.get('content-security-policy')!;
      assert.match(csp, /default-src 'self'/);
      assert.match(csp, /frame-ancestors 'none'/);
      assert.equal(res.headers.get('content-security-policy-report-only'), null);
      assert.equal(res.headers.get('reporting-endpoints'), 'studio-csp="https://app.open-design.ai/api/security/csp-report"');
      for (const cached of [
        await app.request('https://app.open-design.ai/', { method: 'HEAD' }),
        await app.request('https://app.open-design.ai/', { headers: { 'If-None-Match': res.headers.get('etag')! } }),
      ]) {
        assert.equal(cached.headers.get('content-security-policy'), csp);
        assert.equal(cached.headers.get('x-frame-options'), 'DENY');
      }
      const report = {
        method: 'POST',
        headers: { 'content-type': 'application/csp-report', origin: 'https://app.open-design.ai' },
        body: JSON.stringify({ 'csp-report': { 'effective-directive': 'script-src', 'blocked-uri': 'inline' } }),
      };
      const accepted = await app.request('https://app.open-design.ai/api/security/csp-report', report);
      assert.equal(accepted.status, 204);
      const rejected = await app.request('https://preview.open-design.ai/api/security/csp-report', report);
      assert.equal(rejected.status, 403);
      assert.equal(events.filter(line => line.includes('Studio CSP violation')).length, 1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('allows same-origin framing only for valid ?embed=1 Studio documents while keeping non-embed routes denied', async () => {
    const options = { appOrigin: 'https://app.open-design.ai', previewOrigin: 'https://preview.open-design.ai' };
    const reportOnlyEmbed = buildStudioDocumentSecurityHeaders({ ...options, allowSameOriginEmbed: true });
    assert.equal(reportOnlyEmbed['Content-Security-Policy'], "frame-ancestors 'self'");
    assert.match(reportOnlyEmbed['Content-Security-Policy-Report-Only']!, /frame-ancestors 'self'/);
    assert.equal(reportOnlyEmbed['X-Frame-Options'], 'SAMEORIGIN');

    const enforcedEmbed = buildStudioDocumentSecurityHeaders({ ...options, enforce: true, allowSameOriginEmbed: true });
    assert.match(enforcedEmbed['Content-Security-Policy']!, /frame-ancestors 'self'/);
    assert.equal(enforcedEmbed['Content-Security-Policy-Report-Only'], undefined);
    assert.equal(enforcedEmbed['X-Frame-Options'], 'SAMEORIGIN');

    const root = await mkdtemp(path.join(os.tmpdir(), 'om-embed-csp-'));
    try {
      await mkdir(path.join(root, 'studio', 'build'), { recursive: true });
      await writeFile(path.join(root, 'studio', 'build', 'index.html'), '<!doctype html><html><head></head><body>studio</body></html>');
      const { app } = createApiApp({
        config: makeConfig({ STUDIO_CSP_ENFORCE: 'true' }),
        logger: createLogger({ level: 'error' }),
        db: {} as never, storage: {} as never, queues: {} as never, eventBus: {} as never,
        authStore: new InMemoryAuthStore(), authCache: new InMemoryAuthCache(), disableWelcomeBootstrap: true, runtimeRoot: root,
      });

      const pid = '11111111-1111-4111-8111-111111111111';
      for (const embedPath of [
        `/?project=${pid}&embed=1&hostChrome=1&superAgent=1`,
        `/editor/${pid}?embed=1`,
      ]) {
        const res = await app.request(`https://app.open-design.ai${embedPath}`);
        assert.equal(res.status, 200, `Expected 200 for ${embedPath}`);
        assert.match(res.headers.get('content-security-policy') ?? '', /frame-ancestors 'self'/);
        assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');

        const headRes = await app.request(`https://app.open-design.ai${embedPath}`, { method: 'HEAD' });
        assert.equal(headRes.status, 200);
        assert.match(headRes.headers.get('content-security-policy') ?? '', /frame-ancestors 'self'/);
        assert.equal(headRes.headers.get('x-frame-options'), 'SAMEORIGIN');

        const notModified = await app.request(`https://app.open-design.ai${embedPath}`, {
          headers: { 'If-None-Match': res.headers.get('etag')! },
        });
        assert.equal(notModified.status, 304);
        assert.match(notModified.headers.get('content-security-policy') ?? '', /frame-ancestors 'self'/);
        assert.equal(notModified.headers.get('x-frame-options'), 'SAMEORIGIN');
      }

      for (const deniedPath of [
        '/',
        '/agent/5f622283-fe14-42a2-b14d-78168652f98a',
        '/explore',
        '/?embed=0',
        '/?embed=true',
      ]) {
        const res = await app.request(`https://app.open-design.ai${deniedPath}`);
        assert.equal(res.status, 200, `Expected 200 for ${deniedPath}`);
        assert.match(res.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
        assert.equal(res.headers.get('x-frame-options'), 'DENY');
      }

      const notFoundEmbed = await app.request('https://app.open-design.ai/nonexistent-route-xyz?embed=1');
      assert.equal(notFoundEmbed.status, 404);
      assert.match(notFoundEmbed.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
      assert.equal(notFoundEmbed.headers.get('x-frame-options'), 'DENY');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('adds exact Microsoft Clarity script hosts to CSP only when Clarity is enabled and validates PUBLIC_CLARITY_PROJECT_ID', () => {
    const options = { appOrigin: 'https://app.open-design.ai', previewOrigin: 'https://preview.open-design.ai', enforce: true };
    const withoutClarity = buildStudioDocumentSecurityHeaders(options)['Content-Security-Policy']!;
    const withClarity = buildStudioDocumentSecurityHeaders({ ...options, clarityEnabled: true })['Content-Security-Policy']!;

    const scriptsWithout = withoutClarity.split('; ').find((part) => part.startsWith('script-src '))!.split(' ').slice(1);
    const scriptsWith = withClarity.split('; ').find((part) => part.startsWith('script-src '))!.split(' ').slice(1);

    assert.ok(!scriptsWithout.includes('https://www.clarity.ms'));
    assert.ok(!scriptsWithout.includes('https://scripts.clarity.ms'));
    assert.ok(scriptsWith.includes('https://www.clarity.ms'));
    assert.ok(scriptsWith.includes('https://scripts.clarity.ms'));
    assert.ok(!scriptsWith.some((source) => source.includes('*')), 'No wildcard script host is introduced');

    const validCfg = makeConfig({ PUBLIC_CLARITY_PROJECT_ID: 'og123456' });
    assert.equal(validCfg.PUBLIC_CLARITY_PROJECT_ID, 'og123456');
    const unsetCfg = makeConfig({});
    assert.equal(unsetCfg.PUBLIC_CLARITY_PROJECT_ID, undefined);
    const disabledCfg = makeConfig({ PUBLIC_CLARITY_PROJECT_ID: 'off' });
    assert.equal(disabledCfg.PUBLIC_CLARITY_PROJECT_ID, 'off');
    assert.throws(() => makeConfig({ PUBLIC_CLARITY_PROJECT_ID: 'bad<script>' }), /PUBLIC_CLARITY_PROJECT_ID/);
  });

});
