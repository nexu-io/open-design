import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Hono, type MiddlewareHandler } from 'hono';
import type { GameCard } from '../../shared/game-contract.ts';
import { apiUrl, LEGACY_API_PREFIX } from '../../shared/api-paths.ts';
import type { AuthEnv } from '../../src/auth/index.ts';
import {
  GAME_PREVIEW_TOKEN_HEADER,
  extractGamePreviewToken,
  signGamePreviewToken,
  verifyGamePreviewToken,
} from '../../src/auth/game-preview-token.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { isCloudError } from '../../src/contracts/errors.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { PublicGameCatalog } from '../../src/routes/games/public-catalog.ts';
import { createGamesRouter } from '../../src/routes/games/index.ts';
import { createGamePlayRoutes } from '../../src/routes/games/play.ts';
import {
  BuiltinTemplateGameSource,
  GamePlayService,
  normalizeGamePlayAssetPath,
} from '../../src/services/game-play-service.ts';
import type {
  GameLoadStatusSnapshot,
  GamePlayContentSource,
  GamePlayEntryResolution,
  GamePlayResolvedFile,
} from '../../src/services/game-ports.ts';

const legacyGames = `${LEGACY_API_PREFIX}/games`;
const gamePrefixes = [legacyGames, apiUrl('games')];
const SECRET = 'test-game-preview-secret-0123456789abcdef';
const APP_ORIGIN = 'https://app.opengame.test';
const PREVIEW_ORIGIN = 'https://preview.opengame.test';

const USER_A: AuthContext = {
  userId: '11111111-1111-4111-8111-111111111111',
  workspaceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  role: 'owner',
  scopes: ['projects:read', 'projects:write'],
  authMode: 'oidc',
  authMethod: 'session_cookie',
  displayName: 'Account A',
};

const USER_B: AuthContext = {
  userId: '22222222-2222-4222-8222-222222222222',
  workspaceId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  role: 'owner',
  scopes: ['projects:read', 'projects:write'],
  authMode: 'oidc',
  authMethod: 'session_cookie',
  displayName: 'Account B',
};

class FakeDraftSource implements GamePlayContentSource {
  readonly kind = 'project' as const;
  private readonly files = new Map<string, { data: Buffer; mime: string }>();
  public failNextEntryRead = false;
  public resetCount = 0;

  constructor() {
    this.files.set('index.html', {
      data: Buffer.from(
        '<!doctype html><html><head><title>Draft</title></head><body><canvas id="GameCanvas"></canvas><script src="./game.js"></script><script src="./cocos-js/cc.js"></script></body></html>',
        'utf8',
      ),
      mime: 'text/html; charset=utf-8',
    });
    this.files.set('game.js', {
      data: Buffer.from('console.log("draft-game-loaded");', 'utf8'),
      mime: 'text/javascript; charset=utf-8',
    });
    this.files.set('assets/sprite.png', {
      data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      mime: 'image/png',
    });
  }

  async resolveEntry(gameId: string): Promise<GamePlayEntryResolution | null> {
    if (gameId !== 'draft-game-a') return null;
    return {
      id: 'draft-game-a',
      kind: 'project',
      revision: 'rev-42',
      workspaceId: USER_A.workspaceId,
      ownerUserId: USER_A.userId,
      title: 'Private Draft A',
    };
  }

  async readFile(
    gameId: string,
    relativePath: string,
    options?: { revision?: string },
  ): Promise<GamePlayResolvedFile | null> {
    if (gameId !== 'draft-game-a') return null;
    if (relativePath === 'index.html' && this.failNextEntryRead) {
      this.failNextEntryRead = false;
      throw new Error('Transient Shelf read timeout');
    }
    const found = this.files.get(relativePath);
    if (!found) return null;
    return {
      path: relativePath,
      data: found.data,
      mime: found.mime,
      revision: options?.revision ?? 'rev-42',
    };
  }

  async loadStatus(gameId: string): Promise<GameLoadStatusSnapshot | null> {
    if (gameId !== 'draft-game-a') return null;
    return {
      id: gameId,
      phase: 'ready',
      downloadedBytes: 1024,
      totalBytes: 1024,
      bytesPerSec: 0,
      attempt: 1,
      cached: true,
    };
  }

  async resetLoad(gameId: string): Promise<boolean> {
    if (gameId !== 'draft-game-a') return false;
    this.resetCount += 1;
    return true;
  }
}

/** Share content source whose entry/file reads record the requested revision for pinning assertions. */
class FakeShareSource implements GamePlayContentSource {
  readonly kind = 'share' as const;
  readonly resolveRevisions: Array<string | undefined> = [];
  readonly readRevisions: Array<string | undefined> = [];

  async resolveEntry(
    gameId: string,
    options?: { revision?: string },
  ): Promise<GamePlayEntryResolution | null> {
    if (gameId !== 'shared-neon') return null;
    this.resolveRevisions.push(options?.revision);
    return {
      id: gameId,
      kind: 'share',
      revision: 'source-default-rev',
      shareStatus: 'active',
      title: 'Shared Neon',
    };
  }

  async readFile(
    gameId: string,
    relativePath: string,
    options?: { revision?: string },
  ): Promise<GamePlayResolvedFile | null> {
    if (gameId !== 'shared-neon') return null;
    this.readRevisions.push(options?.revision);
    if (relativePath !== 'index.html') return null;
    return {
      path: relativePath,
      data: Buffer.from('<!doctype html><html><body>shared snapshot</body></html>', 'utf8'),
      mime: 'text/html; charset=utf-8',
      revision: options?.revision ?? 'source-default-rev',
    };
  }
}

function mountPlayApp(play: GamePlayService) {
  const resolveHeaderUser = (value: string | undefined): AuthContext | null => {
    if (value === 'user-a') return USER_A;
    if (value === 'user-b') return USER_B;
    return null;
  };
  const optionalAuth: MiddlewareHandler<AuthEnv> = async (c, next) => {
    const user = resolveHeaderUser(c.req.header('x-test-user'));
    if (user) c.set('auth', user);
    await next();
  };

  const app = new Hono<AuthEnv>();
  app.onError((err, c) => {
    if (isCloudError(err)) {
      return c.json(err.toJSON(), err.status as 400 | 401 | 403 | 404 | 410 | 500);
    }
    return c.json({ code: 'INTERNAL_ERROR', error: String(err) }, 500);
  });
  app.route(
    legacyGames,
    createGamePlayRoutes({
      play,
      optionalAuth,
      isIsolatedPreviewRequest: (req) => new URL(req.url).origin === PREVIEW_ORIGIN,
    }),
  );
  return app;
}

describe('Published template frame ancestors', () => {
  const pin = '12345678-1234-1234-1234-123456789abc';
  const shell = 'https://shell.example.test';
  const template: GamePlayContentSource = {
    kind: 'template',
    async resolveEntry(id, options) {
      if (id !== 'sample-arcade') return null;
      return { id, kind: 'template', revision: pin, templatePublicationId: options?.templatePublicationId };
    },
    async readFile(_id, path) {
      return { path, data: Buffer.from('<html></html>'), mime: 'text/html', revision: pin };
    },
  };

  function createApp(extra?: string) {
    const config = parseConfig({
      NODE_ENV: 'test', WORKER_ROLE: 'api', AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://localhost/test', REDIS_URL: 'redis://localhost',
      GAME_PUBLIC_TEMPLATE_EXTRA_FRAME_ANCESTORS: extra,
    });
    return mountPlayApp(new GamePlayService({
      sources: [template, new FakeDraftSource(), new FakeShareSource()],
      tokenSecret: SECRET,
      appOrigin: APP_ORIGIN,
      previewOrigin: PREVIEW_ORIGIN,
      publicTemplateExtraFrameAncestors: config.GAME_PUBLIC_TEMPLATE_EXTRA_FRAME_ANCESTORS,
    }));
  }

  it('rejects invalid entries at startup even alongside valid origins', () => {
    for (const value of [
      '*', 'https://*.example.test', 'http://example.test', 'example.test', 'https://',
      shell + '/path', shell + '/', shell + '/..', shell + '?x', shell + '#x', shell + ':65536',
      shell + ':', shell + ':0', 'https://.', 'https://..',
      'https://user@example.test', shell + ';script-src', shell + ' https://other.test', '',
    ]) {
      const invalid = /INVALID_CONFIG: GAME_PUBLIC_TEMPLATE_EXTRA_FRAME_ANCESTORS/;
      assert.throws(() => createApp(shell + ',' + value), invalid);
      assert.throws(() => new GamePlayService({
        sources: [template], tokenSecret: SECRET, appOrigin: APP_ORIGIN,
        publicTemplateExtraFrameAncestors: [shell, value],
      }), invalid);
    }
  });

  it('appends origins only to isolated publication entry HTML after the signed redirect, including warm loads', async () => {
    const gamePath = `${legacyGames}/sample-arcade`;
    const path = `${gamePath}/play/.publication/${pin}/index.html`;
    async function policy(app: ReturnType<typeof createApp>, url: string) {
      const res = await app.request(url);
      assert.equal(res.status, 200);
      const csp = res.headers.get('content-security-policy');
      assert.ok(csp);
      return csp;
    }
    const baseline = createApp();
    const original = await policy(baseline, PREVIEW_ORIGIN + path);
    assert.ok(original.endsWith('frame-ancestors ' + APP_ORIGIN));
    const unpinned = await baseline.request(`${APP_ORIGIN}${gamePath}/preview-url`);
    assert.equal(await policy(baseline, (await unpinned.json()).url), original);
    for (const empty of ['', '   ']) {
      assert.equal(await policy(createApp(empty), PREVIEW_ORIGIN + path), original);
    }
    const configured = createApp([shell, APP_ORIGIN, shell.toUpperCase(), 'https://second.test:8443'].join(', '));
    for (const warm of ['', '&warm=1']) {
      const res = await configured.request(`${APP_ORIGIN}${gamePath}/preview-url?kind=template&templatePublicationId=${pin}${warm}`);
      assert.equal(res.status, 200);
      const redirect = await configured.request((await res.json()).url);
      assert.equal(redirect.status, 302);
      assert.equal(redirect.headers.get('location'), path);
      assert.equal(await policy(configured, PREVIEW_ORIGIN + path), original + ' ' + shell + ' https://second.test:8443');
    }

    for (const url of [
      APP_ORIGIN + path,
      PREVIEW_ORIGIN + path.replace('index.html', 'nested.html'),
      PREVIEW_ORIGIN + path.replace('index.html', 'sub/index.html'),
    ]) {
      assert.equal(await policy(configured, url), await policy(baseline, url));
    }
    for (const id of ['draft-game-a', 'shared-neon', 'sample-arcade']) {
      const res = await configured.request(`${APP_ORIGIN}${legacyGames}/${id}/preview-url`, {
        headers: { 'x-test-user': 'user-a' },
      });
      assert.equal(res.status, 200);
      const { url } = await res.json();
      assert.equal(await policy(configured, url), await policy(baseline, url));
      const signedPin = new URL(url);
      signedPin.pathname = signedPin.pathname.replace(/index\.html$/, `.publication/${pin}/index.html`);
      if (id === 'sample-arcade') {
        assert.equal(await policy(configured, signedPin.href), original);
      } else {
        assert.equal((await configured.request(signedPin.href)).status, 403);
        const forged = PREVIEW_ORIGIN + path.replace('sample-arcade', id);
        assert.equal((await configured.request(forged)).status, 404);
      }
    }
  });
});

describe('SC-2 Game Play Engine & Isolated Preview Token', () => {
  it('TC-SC-05: signs and verifies HS256 preview tokens and blocks tampered, expired, or mismatched tokens', () => {
    let nowMs = 1_700_000_000_000;
    const signed = signGamePreviewToken(
      {
        gameId: 'neon-racer',
        kind: 'template',
        revision: 'v1.2',
        ttlSec: 60,
        nowMs,
      },
      SECRET,
    );
    assert.ok(signed.token.startsWith('om_gpt_'));

    const valid = verifyGamePreviewToken(signed.token, SECRET, {
      expectedGameId: 'neon-racer',
      expectedKind: 'template',
      expectedRevision: 'v1.2',
      nowMs,
    });
    assert.ok(valid);
    assert.equal(valid.gid, 'neon-racer');
    assert.equal(valid.rev, 'v1.2');

    // Wrong gameId rejected
    assert.equal(
      verifyGamePreviewToken(signed.token, SECRET, { expectedGameId: 'other-game', nowMs }),
      null,
    );

    // Tampered signature rejected
    const tampered = signed.token.slice(0, -1) + (signed.token.endsWith('a') ? 'b' : 'a');
    assert.equal(verifyGamePreviewToken(tampered, SECRET, { expectedGameId: 'neon-racer', nowMs }), null);

    // Expired token rejected
    nowMs += 61_000;
    assert.equal(verifyGamePreviewToken(signed.token, SECRET, { expectedGameId: 'neon-racer', nowMs }), null);

    // Header & path-embedded token extraction ignores cookies
    const headerReq = new Request(`${PREVIEW_ORIGIN}/motion-api/games/neon-racer/play/index.html`, {
      headers: { [GAME_PREVIEW_TOKEN_HEADER]: signed.token, cookie: 'om_session=secret' },
    });
    assert.equal(extractGamePreviewToken(headerReq), signed.token);

    const cookieOnlyReq = new Request(`${PREVIEW_ORIGIN}/motion-api/games/neon-racer/play/index.html`, {
      headers: { cookie: 'om_session=secret' },
    });
    assert.equal(extractGamePreviewToken(cookieOnlyReq), null);
  });

  it('TC-SC-06: serves multi-file relative assets via isolated preview origin and rejects path traversal with 400', async () => {
    const tempDir = await mkdtemp(path.join(tmpdir(), 'opengame-play-test-'));
    try {
      const gameDir = path.join(tempDir, 'sample-arcade');
      await mkdir(path.join(gameDir, 'assets'), { recursive: true });
      await writeFile(
        path.join(gameDir, 'game.json'),
        JSON.stringify({ id: 'sample-arcade', title: 'Sample Arcade', updatedAt: '2026-11-30T10:00:00.000Z' }),
      );
      await writeFile(
        path.join(gameDir, 'index.html'),
        '<!doctype html><html><head><title>Sample</title></head><body><script src="./app.js"></script><img src="./assets/icon.svg" /></body></html>',
      );
      await writeFile(path.join(gameDir, 'app.js'), 'window.__gameReady = true;');
      await writeFile(path.join(gameDir, 'assets', 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');

      const play = new GamePlayService({
        sources: [new BuiltinTemplateGameSource({ templatesRoot: tempDir })],
        tokenSecret: SECRET,
        appOrigin: APP_ORIGIN,
        previewOrigin: PREVIEW_ORIGIN,
      });
      const app = mountPlayApp(play);

      // 1. Resolve isolated preview URL
      const previewRes = await app.request(`${APP_ORIGIN}/motion-api/games/sample-arcade/preview-url`);
      assert.equal(previewRes.status, 200);
      const previewData = await previewRes.json();
      assert.equal(previewData.isolated, true);
      assert.ok(previewData.url.startsWith(`${PREVIEW_ORIGIN}/motion-api/games/sample-arcade/play/~t/om_gpt_`));

      // 2. Cookie-only request to isolated preview origin MUST be rejected with 401
      const cookieOnly = await app.request(
        `${PREVIEW_ORIGIN}/motion-api/games/sample-arcade/play/index.html`,
        { headers: { cookie: 'om_session=should-be-ignored' } },
      );
      assert.equal(cookieOnly.status, 401);

      // 3. Entry HTML on isolated origin with path-embedded token succeeds with CSP & audio/viewport bridges
      const entryUrl = `${previewData.url}&gameStartup=1&audioBridge=1&omViewportGuard=1`;
      const htmlRes = await app.request(entryUrl);
      assert.equal(htmlRes.status, 200);
      assert.match(htmlRes.headers.get('content-type') ?? '', /^text\/html/);
      assert.equal(htmlRes.headers.get('cache-control'), 'no-store, no-transform');
      const csp = htmlRes.headers.get('content-security-policy') ?? '';
      assert.match(csp, /script-src [^;]*data: blob:/);
      assert.match(csp, /style-src [^;]*data: blob:/);
      assert.match(csp, /worker-src 'none'/);
      assert.match(csp, /sandbox allow-scripts/);
      assert.match(csp, /allow-same-origin/);
      assert.match(csp, new RegExp(`frame-ancestors ${APP_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:;|$)`));
      assert.doesNotMatch(csp, /frame-ancestors [^;]*'self'/);
      assert.equal(htmlRes.headers.get('origin-agent-cluster'), '?1');
      assert.equal(htmlRes.headers.get('referrer-policy'), 'no-referrer');
      const htmlBody = await htmlRes.text();
      assert.ok(htmlBody.includes('vela:game-audio'), 'Expected audio bridge injection');

      // 4. Relative subresources resolve seamlessly under `/~t/<token>/...` without cookies
      const baseDirUrl = new URL('./', previewData.url);
      const jsRes = await app.request(new URL('./app.js', baseDirUrl).href);
      assert.equal(jsRes.status, 200);
      assert.match(jsRes.headers.get('content-type') ?? '', /^text\/javascript/);
      assert.doesNotMatch(jsRes.headers.get('cache-control') ?? '', /no-transform/);
      // A private game file reached through a CDN must not be kept there for other visitors (OPEND-6533).
      for (const res of [htmlRes, jsRes]) {
        assert.equal(res.headers.get('cdn-cache-control'), 'no-store');
        assert.equal(res.headers.get('cloudflare-cdn-cache-control'), 'no-store');
      }
      assert.equal(await jsRes.text(), 'window.__gameReady = true;');

      const svgRes = await app.request(new URL('./assets/icon.svg', baseDirUrl).href);
      assert.equal(svgRes.status, 200);
      assert.equal(svgRes.headers.get('content-type'), 'image/svg+xml');
      assert.doesNotMatch(svgRes.headers.get('content-security-policy') ?? '', /(?:script|style)-src [^;]*(?:blob:|data:)/);

      // 5. Path traversal and hidden-file attempts are rejected cleanly (400 INVALID_PATH on route match)
      const encodedSlashTraversal = await app.request(
        `${APP_ORIGIN}/motion-api/games/sample-arcade/play/..%2fsecret.txt`,
      );
      assert.equal(encodedSlashTraversal.status, 400);
      const hiddenDotFile = await app.request(
        `${APP_ORIGIN}/motion-api/games/sample-arcade/play/.env`,
      );
      assert.equal(hiddenDotFile.status, 400);
      const urlNormalizedTraversal = await app.request(
        `${APP_ORIGIN}/motion-api/games/sample-arcade/play/%2e%2e/secret.txt`,
      );
      assert.ok(urlNormalizedTraversal.status === 400 || urlNormalizedTraversal.status === 404);
      assert.throws(() => normalizeGamePlayAssetPath('../etc/passwd'), { code: 'INVALID_PATH' });
      assert.throws(() => normalizeGamePlayAssetPath('.env'), { code: 'INVALID_PATH' });
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('TC-SC-07 & TC-SC-08: enforces draft authz (401/403), load-status/reset, and emits startup failed signal on entry error', async () => {
    const draftSource = new FakeDraftSource();
    const play = new GamePlayService({
      sources: [draftSource],
      tokenSecret: SECRET,
      appOrigin: APP_ORIGIN,
      previewOrigin: PREVIEW_ORIGIN,
    });
    const app = mountPlayApp(play);

    // Anonymous caller cannot obtain preview URL for private draft -> 401
    const anonPreview = await app.request(`${APP_ORIGIN}/motion-api/games/draft-game-a/preview-url`);
    assert.equal(anonPreview.status, 401);

    // Account B (different workspace) cannot obtain preview URL -> 403
    const otherUserPreview = await app.request(`${APP_ORIGIN}/motion-api/games/draft-game-a/preview-url`, {
      headers: { 'x-test-user': 'user-b' },
    });
    assert.equal(otherUserPreview.status, 403);

    // Account A obtains preview URL cleanly
    const ownerPreview = await app.request(`${APP_ORIGIN}/motion-api/games/draft-game-a/preview-url`, {
      headers: { 'x-test-user': 'user-a' },
    });
    assert.equal(ownerPreview.status, 200);
    const previewData = await ownerPreview.json();
    assert.equal(previewData.kind, 'project');
    assert.equal(previewData.revision, 'rev-42');

    // Load status & load reset work cleanly
    const statusRes = await app.request(`${APP_ORIGIN}/motion-api/games/draft-game-a/load-status`, {
      headers: { 'x-test-user': 'user-a' },
    });
    assert.equal(statusRes.status, 200);
    assert.equal((await statusRes.json()).phase, 'ready');

    const resetRes = await app.request(`${APP_ORIGIN}/motion-api/games/draft-game-a/load-reset`, {
      method: 'POST',
      headers: { 'x-test-user': 'user-a' },
    });
    assert.equal(resetRes.status, 200);
    assert.equal((await resetRes.json()).reset, true);
    assert.equal(draftSource.resetCount, 1);

    // Transient source failure with gameStartup=1 emits opengame:startup failed message so UI shows Retry
    draftSource.failNextEntryRead = true;
    const failedEntry = await app.request(`${previewData.url}&gameStartup=1`);
    assert.equal(failedEntry.status, 503);
    assert.equal(failedEntry.headers.get('cache-control'), 'no-store, no-transform');
    const failedHtml = await failedEntry.text();
    assert.ok(failedHtml.includes("type:'opengame:startup',state:'failed'"));

    // Next retry succeeds and injects Cocos startup monitor
    const retryEntry = await app.request(`${previewData.url}&gameStartup=1`);
    assert.equal(retryEntry.status, 200);
    const retryHtml = await retryEntry.text();
    assert.ok(retryHtml.includes('data-om-game-ads-mock="1"'));
    assert.ok(retryHtml.includes('og_preview:draft-game-a:'));
    assert.ok(retryHtml.includes("type:'opengame:startup',state"));
  });

  it('serves hosted R2-cached template bundles when index.html is absent from templates/games/<id>', async () => {
    const tempRoot = await mkdtemp(path.join(tmpdir(), 'opengame-hosted-play-'));
    try {
      const templatesRoot = path.join(tempRoot, 'games');
      const cacheDir = path.join(tempRoot, 'cache');
      const manifestPath = path.join(tempRoot, 'game-downloads.json');
      const bundleSha = 'a'.repeat(64);
      const gameId = 'tetris-classic-hosted';

      // Checkout folder only contains game.json + cover.webp (mirrors hosted R2 templates in git)
      await mkdir(path.join(templatesRoot, gameId), { recursive: true });
      await writeFile(
        path.join(templatesRoot, gameId, 'game.json'),
        JSON.stringify({ id: gameId, title: 'Hosted Tetris', updatedAt: '2026-11-25T00:00:00.000Z' }),
      );
      await writeFile(path.join(templatesRoot, gameId, 'cover.webp'), Buffer.from('WEBPCOVER'));
      await writeFile(
        manifestPath,
        JSON.stringify({ schemaVersion: 1, games: { [gameId]: { sha256: bundleSha, bytes: 1024 } } }),
      );

      // Pre-populated cache directory simulates a materialized R2 bundle
      await mkdir(path.join(cacheDir, bundleSha, 'assets'), { recursive: true });
      await writeFile(
        path.join(cacheDir, bundleSha, 'index.html'),
        '<!doctype html><html><head></head><body><canvas id="GameCanvas"></canvas></body></html>',
      );
      await writeFile(
        path.join(cacheDir, bundleSha, 'assets', 'main.js'),
        'console.log("hosted tetris ready");',
      );

      const source = new BuiltinTemplateGameSource({ templatesRoot, cacheDir, manifestPath });
      const cover = await source.readFile(gameId, 'cover.webp');
      assert.ok(cover, 'cover.webp should serve directly from checkout dir');
      assert.equal(cover.data.toString('utf8'), 'WEBPCOVER');

      const entry = await source.readFile(gameId, 'index.html');
      assert.ok(entry, 'index.html should resolve from hosted bundle cache');
      assert.ok(entry.data.toString('utf8').includes('id="GameCanvas"'));

      const js = await source.readFile(gameId, 'assets/main.js');
      assert.ok(js, 'relative bundle sub-assets should resolve from cached hosted bundle dir');
      assert.ok(js.data.toString('utf8').includes('hosted tetris ready'));
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('hardens CSP against X-Forwarded-Host injection, blocks game.json, supports Range/304/OPTIONS, and handles IDs containing "play"', async () => {
    const tempRoot = await mkdtemp(path.join(tmpdir(), 'opengame-hardening-'));
    try {
      const gameId = 'playground-racer';
      const gameDir = path.join(tempRoot, gameId);
      await mkdir(path.join(gameDir, 'assets'), { recursive: true });
      await writeFile(
        path.join(gameDir, 'game.json'),
        JSON.stringify({ id: gameId, title: 'Playground Racer', rawPrompt: 'secret authoring prompt' }),
      );
      await writeFile(
        path.join(gameDir, 'index.html'),
        '<!doctype html><html><head></head><body><canvas></canvas></body></html>',
      );
      await writeFile(path.join(gameDir, 'assets', 'bgm.mp3'), Buffer.from('0123456789ABCDEF'));

      const play = new GamePlayService({
        sources: [new BuiltinTemplateGameSource({ templatesRoot: tempRoot, cacheDir: null })],
        tokenSecret: SECRET,
        appOrigin: APP_ORIGIN,
        previewOrigin: PREVIEW_ORIGIN,
      });
      const app = mountPlayApp(play);

      // 1. Leading dot/underscore rev sanitizes cleanly without throwing 500
      const previewRes = await app.request(`${APP_ORIGIN}/motion-api/games/${gameId}/preview-url?rev=.bad_rev`);
      assert.equal(previewRes.status, 200);
      const { url } = await previewRes.json();

      // 2. Spoofed X-Forwarded-Host must NEVER leak into Content-Security-Policy
      const entryRes = await app.request(url, {
        headers: { 'x-forwarded-host': 'evil.example; script-src *', 'x-forwarded-proto': 'http' },
      });
      assert.equal(entryRes.status, 200);
      const csp = entryRes.headers.get('content-security-policy') ?? '';
      assert.ok(!csp.includes('evil.example'), `CSP must ignore spoofed X-Forwarded-Host: ${csp}`);
      assert.ok(csp.includes(`${PREVIEW_ORIGIN}/motion-api/games/${gameId}/play/`));
      assert.ok(csp.includes("font-src 'self' data: blob:"));

      // 3. Trailing-slash token URL resolves to index.html cleanly (not 400)
      const trailingDirUrl = url.replace('/index.html', '/');
      const trailingRes = await app.request(trailingDirUrl);
      assert.equal(trailingRes.status, 200);

      // 4. Private metadata game.json is blocked with 404
      const metaUrl = new URL('./game.json', url).href;
      const metaRes = await app.request(metaUrl);
      assert.equal(metaRes.status, 404);

      // 5. Subresource supports ETag 304 and HTTP Range 206 (Safari audio/video)
      const audioUrl = new URL('./assets/bgm.mp3', url).href;
      const fullAudio = await app.request(audioUrl);
      assert.equal(fullAudio.status, 200);
      assert.equal(fullAudio.headers.get('accept-ranges'), 'bytes');
      const etag = fullAudio.headers.get('etag')!;
      assert.ok(etag);

      const notModified = await app.request(audioUrl, { headers: { 'if-none-match': etag } });
      assert.equal(notModified.status, 304);

      const partial = await app.request(audioUrl, { headers: { range: 'bytes=0-3' } });
      assert.equal(partial.status, 206);
      assert.equal(partial.headers.get('content-range'), 'bytes 0-3/16');
      assert.equal(await partial.text(), '0123');

      // 6. Main-origin OPTIONS preflight succeeds (204) and non-isolated mode emits ACAO: *
      const optRes = await app.request(`${APP_ORIGIN}/motion-api/games/${gameId}/play/assets/bgm.mp3`, {
        method: 'OPTIONS',
      });
      assert.equal(optRes.status, 204);
      const nonIsoAudio = await app.request(`${APP_ORIGIN}/motion-api/games/${gameId}/play/assets/bgm.mp3`);
      assert.equal(nonIsoAudio.status, 200);
      assert.equal(nonIsoAudio.headers.get('access-control-allow-origin'), '*');
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('returns only market and trusted preview configuration for a mounted game', async () => {
    const play = new GamePlayService({ sources: [], tokenSecret: SECRET, appOrigin: APP_ORIGIN });
    const router = createGamesRouter({ play: new GamePlayService({ sources: [], tokenSecret: SECRET, appOrigin: APP_ORIGIN, previewOrigin: PREVIEW_ORIGIN }) });
    const res = await router.request('/runtime-config?previewOrigin=https://other.example', { headers: { 'cf-ipcountry': 'CN' } });
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await res.json(), { publishMarket: 'cn', previewOrigin: PREVIEW_ORIGIN });
    const fallback = await createGamesRouter({ play }).request('/runtime-config');
    assert.deepEqual(await fallback.json(), { publishMarket: 'global', previewOrigin: null });
  });

  it('uses the first valid trusted country hint for the publishing market', async () => {
    const router = createGamesRouter({ play: new GamePlayService({ sources: [], tokenSecret: SECRET, appOrigin: APP_ORIGIN }) });
    for (const [headers, publishMarket] of [
      [{ 'CloudFront-Viewer-Country': ' cn ' }, 'cn'],
      [{ 'CF-IPCountry': 'XX', 'X-Vercel-IP-Country': 'T1', 'X-Country-Code': 'CN' }, 'cn'],
      [{ 'CF-IPCountry': 'US', 'CloudFront-Viewer-Country': 'CN' }, 'global'],
      [{ 'X-Vercel-IP-Country': 'CN', 'X-Country-Code': 'US' }, 'cn'],
      [{ 'X-Country-Code': 'XX' }, 'global'],
    ] as const) {
      const res = await router.request('/runtime-config', { headers });
      assert.deepEqual(await res.json(), { publishMarket, previewOrigin: null });
    }
  });

  it('preserves CloudError HTTP statuses (400/401/404) instead of 500 when nested under createGamesRouter', async () => {
    const play = new GamePlayService({
      sources: [
        new BuiltinTemplateGameSource({ templatesRoot: '/nonexistent-dir', cacheDir: null }),
        new FakeDraftSource(),
      ],
      tokenSecret: SECRET,
      appOrigin: APP_ORIGIN,
      previewOrigin: PREVIEW_ORIGIN,
    });

    // Mount identically to src/entrypoints/api.ts (parent -> createGamesRouter -> child play sub-router)
    const parent = new Hono<AuthEnv>();
    const gamesRouter = createGamesRouter({ play });
    parent.route(legacyGames, gamesRouter);
    parent.route('/cloud-api/games', gamesRouter);

    for (const prefix of gamePrefixes) {
      const missingFile = await parent.request(`${APP_ORIGIN}${prefix}/missing-game/play/assets/cover.png`);
      assert.equal(missingFile.status, 404);
      assert.equal((await missingFile.json()).code, 'NOT_FOUND');

      const badId = await parent.request(`${APP_ORIGIN}${prefix}/!invalid!/play/index.html`);
      assert.equal(badId.status, 400);
      assert.equal((await badId.json()).code, 'INVALID_ARGUMENT');

      const unauthDraft = await parent.request(`${APP_ORIGIN}${prefix}/draft-game-a/preview-url?kind=project`);
      assert.equal(unauthDraft.status, 401);
      assert.equal((await unauthDraft.json()).code, 'UNAUTHORIZED');
    }

    const cloudTokenReq = new Request(
      `${PREVIEW_ORIGIN}/cloud-api/games/tetris-classic-pro/play/~t/om_gpt_sample_token/index.html`,
    );
    assert.equal(extractGamePreviewToken(cloudTokenReq), 'om_gpt_sample_token');
  });

  it('serves newly published templates dynamically when the active Prism release directory rotates', async () => {
    const tempRoot = await mkdtemp(path.join(tmpdir(), 'opengame-prism-play-'));
    try {
      const release1 = path.join(tempRoot, 'pub-1', 'games');
      const release2 = path.join(tempRoot, 'pub-2', 'games');
      await mkdir(path.join(release1, 'prism-game-v1'), { recursive: true });
      await writeFile(
        path.join(release1, 'prism-game-v1', 'game.json'),
        JSON.stringify({ id: 'prism-game-v1', title: 'Prism Release 1', updatedAt: '2026-12-01T00:00:00.000Z' }),
      );
      await writeFile(
        path.join(release1, 'prism-game-v1', 'index.html'),
        '<!doctype html><html><body>v1</body></html>',
      );

      await mkdir(path.join(release2, 'prism-game-v2'), { recursive: true });
      await writeFile(
        path.join(release2, 'prism-game-v2', 'game.json'),
        JSON.stringify({ id: 'prism-game-v2', title: 'Prism Release 2', updatedAt: '2026-12-02T00:00:00.000Z' }),
      );
      await writeFile(
        path.join(release2, 'prism-game-v2', 'index.html'),
        '<!doctype html><html><body>brand new prism template v2</body></html>',
      );

      let activeDir = release1;
      const source = new BuiltinTemplateGameSource({
        templatesRoot: path.join(tempRoot, 'empty-checkout'),
        cacheDir: null,
        resolveTemplatesRoot: async () => ({ dir: activeDir, fromPrism: true }),
      });

      const entry1 = await source.resolveEntry('prism-game-v1');
      assert.equal(entry1?.title, 'Prism Release 1');
      assert.equal(await source.resolveEntry('prism-game-v2'), null);

      // Simulate Prism publishing a brand-new template release without restarting or deploying code
      activeDir = release2;
      const entry2 = await source.resolveEntry('prism-game-v2');
      assert.equal(entry2?.title, 'Prism Release 2');
      const file2 = await source.readFile('prism-game-v2', 'index.html');
      assert.ok(file2?.data.toString('utf8').includes('brand new prism template v2'));
      const status2 = await source.loadStatus('prism-game-v2');
      assert.equal(status2?.phase, 'cached');
      assert.equal(status2?.cached, true);
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('falls through non-isolated NOT_FOUND to downstream Cloud Bridge while never falling through on isolated preview origin', async () => {
    const tempRoot = await mkdtemp(path.join(tmpdir(), 'opengame-fallthrough-'));
    try {
      const tplDir = path.join(tempRoot, 'sample-tpl');
      await mkdir(tplDir, { recursive: true });
      await writeFile(path.join(tplDir, 'game.json'), JSON.stringify({ id: 'sample-tpl', title: 'Sample Tpl' }));
      await writeFile(path.join(tplDir, 'index.html'), '<!doctype html><html><body>tpl</body></html>');
      // Even if an old bundle contains a trailer, it must never enter the public template asset cache.
      await mkdir(path.join(tplDir, 'trailer'));
      await writeFile(path.join(tplDir, 'trailer/trailer.mp4'), 'private bytes');

      const play = new GamePlayService({
        sources: [new BuiltinTemplateGameSource({ templatesRoot: tempRoot, cacheDir: null })],
        tokenSecret: SECRET,
        appOrigin: APP_ORIGIN,
        previewOrigin: PREVIEW_ORIGIN,
      });

      const app = new Hono<AuthEnv>();
      const gamesRouter = createGamesRouter({
        play,
        isIsolatedPreviewRequest: (req) => new URL(req.url).origin === PREVIEW_ORIGIN,
        fallbackToNextOnNotFound: true,
      });
      app.route(legacyGames, gamesRouter);
      app.route('/cloud-api/games', gamesRouter);
      for (const prefix of gamePrefixes) {
        app.all(`${prefix}/*`, (c) =>
          c.json({ handledBy: 'cloud-bridge', path: new URL(c.req.url).pathname }, 200),
        );
      }

      // Every game prefix keeps identical behavior, including the platform-neutral `/cloud-api/games`
      // mount that falls through to Cloud Bridge exactly like `/motion-api/games`.
      for (const prefix of gamePrefixes) {
        // Workspace/remixed game missing from BuiltinTemplateGameSource falls through on main origin (even with gameStartup=1)
        const remixRes = await app.request(
          `${APP_ORIGIN}${prefix}/workspace-remix-9/play/index.html?gameStartup=1`,
        );
        assert.equal(remixRes.status, 200);
        assert.equal((await remixRes.json()).handledBy, 'cloud-bridge');

        // Only the authenticated Cloud Bridge may handle a recorded trailer on the main origin.
        const trailerRes = await app.request(`${APP_ORIGIN}${prefix}/sample-tpl/play/trailer/trailer.mp4`);
        assert.equal(trailerRes.status, 200);
        assert.equal((await trailerRes.json()).handledBy, 'cloud-bridge');

        // Built-in template entry is served directly by SC-2 without hitting Cloud Bridge
        const tplRes = await app.request(`${APP_ORIGIN}${prefix}/sample-tpl/play/index.html`);
        assert.equal(tplRes.status, 200);
        assert.ok((await tplRes.text()).includes('tpl'));
        assert.equal(tplRes.headers.get('etag'), null);

        // Isolated preview origin NEVER falls through to Cloud Bridge (returns 404 directly)
        const signed = signGamePreviewToken({ gameId: 'sample-tpl', kind: 'template', revision: 'v1' }, SECRET);
        const isoMissing = await app.request(
          `${PREVIEW_ORIGIN}${prefix}/sample-tpl/play/~t/${encodeURIComponent(signed.token)}/trailer/trailer.mp4`,
        );
        assert.equal(isoMissing.status, 404);
      }
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('pins share playback to the snapshot revision and fails closed on missing or revoked shares', async () => {
    const shareSnapshot = {
      slug: 'shared-neon',
      gameId: 'shared-neon',
      title: 'Shared Neon',
      description: 'Pinned share snapshot',
      coverUrl: null,
      revision: 'snap-2026-11',
      status: 'active' as const,
      updatedAt: '2026-11-30T10:00:00.000Z',
    };

    // 1. Client-supplied `?rev=` never overrides the pinned snapshot revision.
    const shareSource = new FakeShareSource();
    const pinnedPlay = new GamePlayService({
      sources: [shareSource],
      tokenSecret: SECRET,
      appOrigin: APP_ORIGIN,
      previewOrigin: PREVIEW_ORIGIN,
      shares: { getShareSnapshot: async () => shareSnapshot },
    });
    const pinnedApp = mountPlayApp(pinnedPlay);

    const previewRes = await pinnedApp.request(
      `${APP_ORIGIN}/motion-api/games/shared-neon/preview-url?kind=share&rev=tampered`,
    );
    assert.equal(previewRes.status, 200);
    const previewData = await previewRes.json();
    assert.equal(previewData.kind, 'share');
    assert.equal(previewData.revision, 'snap-2026-11');
    assert.ok(previewData.url.includes('rev=snap-2026-11'), previewData.url);
    assert.ok(!previewData.url.includes('tampered'), previewData.url);
    const pathToken = extractGamePreviewToken(new Request(previewData.url));
    assert.ok(pathToken);
    assert.equal(
      verifyGamePreviewToken(pathToken, SECRET, { expectedGameId: 'shared-neon' })?.rev,
      'snap-2026-11',
    );
    assert.deepEqual(shareSource.resolveRevisions, ['snap-2026-11']);

    // Plain play with a tampered `rev` still reads the pinned snapshot revision.
    const playRes = await pinnedApp.request(
      `${APP_ORIGIN}/motion-api/games/shared-neon/play/index.html?rev=tampered&omViewportGuard=1`,
    );
    assert.equal(playRes.status, 200);
    const shareHtml = await playRes.text();
    assert.match(shareHtml, /shared snapshot/);
    assert.doesNotMatch(shareHtml, /data-om-game-ads-mock/);
    assert.deepEqual(shareSource.readRevisions, ['snap-2026-11']);

    // Path-embedded preview token plus a tampered `rev` also reads the pinned revision.
    const tokenRes = await pinnedApp.request(
      `${APP_ORIGIN}/motion-api/games/shared-neon/play/~t/${encodeURIComponent(pathToken)}/index.html?rev=tampered`,
    );
    assert.equal(tokenRes.status, 200);
    assert.deepEqual(shareSource.readRevisions, ['snap-2026-11', 'snap-2026-11']);
    assert.ok(shareSource.resolveRevisions.every((revision) => revision === 'snap-2026-11'));

    // 2. A wired share snapshot port without a snapshot fails closed (404) even though the source holds the ID.
    const missingSource = new FakeShareSource();
    const missingPlay = new GamePlayService({
      sources: [missingSource],
      tokenSecret: SECRET,
      appOrigin: APP_ORIGIN,
      previewOrigin: PREVIEW_ORIGIN,
      shares: { getShareSnapshot: async () => null },
    });
    const missingApp = mountPlayApp(missingPlay);
    const missingPreview = await missingApp.request(
      `${APP_ORIGIN}/motion-api/games/shared-neon/preview-url?kind=share`,
    );
    assert.equal(missingPreview.status, 404);
    assert.equal((await missingPreview.json()).code, 'NOT_FOUND');
    const missingEntry = await missingApp.request(`${APP_ORIGIN}/motion-api/games/shared-neon/play/index.html`);
    assert.equal(missingEntry.status, 404);
    assert.deepEqual(missingSource.resolveRevisions, []);
    assert.deepEqual(missingSource.readRevisions, []);

    // 3. A non-active share returns 410 Gone and never reads files.
    const revokedSource = new FakeShareSource();
    const revokedPlay = new GamePlayService({
      sources: [revokedSource],
      tokenSecret: SECRET,
      appOrigin: APP_ORIGIN,
      previewOrigin: PREVIEW_ORIGIN,
      shares: { getShareSnapshot: async () => ({ ...shareSnapshot, status: 'revoked' as const }) },
    });
    const revokedApp = mountPlayApp(revokedPlay);
    const revokedPreview = await revokedApp.request(
      `${APP_ORIGIN}/motion-api/games/shared-neon/preview-url?kind=share`,
    );
    assert.equal(revokedPreview.status, 410);
    assert.equal((await revokedPreview.json()).code, 'NOT_FOUND');
    const revokedEntry = await revokedApp.request(`${APP_ORIGIN}/motion-api/games/shared-neon/play/index.html`);
    assert.equal(revokedEntry.status, 410);
    assert.deepEqual(revokedSource.resolveRevisions, []);
    assert.deepEqual(revokedSource.readRevisions, []);
  });

  it('fails closed on project draft authz, enforces token wid/uid binding, rejects anonymous load-reset, and handles ENOTDIR/weak-ETag/symlink root', async () => {
    // 1. Project source omitting workspaceId fails CLOSED (403), never open
    const unownedSource: GamePlayContentSource = {
      kind: 'project',
      resolveEntry: async (id) => (id === 'unowned-draft' ? { id, kind: 'project', revision: 'r1' } : null),
      readFile: async () => ({
        path: 'index.html',
        data: Buffer.from('<!doctype html><html><body>secret</body></html>'),
        mime: 'text/html; charset=utf-8',
        revision: 'r1',
      }),
    };
    const closedPlay = new GamePlayService({
      sources: [unownedSource],
      tokenSecret: SECRET,
      appOrigin: APP_ORIGIN,
      previewOrigin: PREVIEW_ORIGIN,
    });
    await assert.rejects(
      () => closedPlay.resolvePreviewUrl({ auth: USER_A, gameId: 'unowned-draft' }),
      (err: unknown) => isCloudError(err) && err.status === 403,
    );

    // 2. owner-only policy rejects workspace peer even if projects.getProject returns record, and rejects token uid/wid mismatch
    const peerInWorkspaceA: AuthContext = {
      ...USER_B,
      workspaceId: USER_A.workspaceId,
    };
    const ownerOnlyPlay = new GamePlayService({
      sources: [new FakeDraftSource()],
      tokenSecret: SECRET,
      appOrigin: APP_ORIGIN,
      previewOrigin: PREVIEW_ORIGIN,
      draftPolicy: 'owner-only',
      projects: {
        getProject: async (_auth, id) =>
          id === 'draft-game-a'
            ? {
                id,
                workspaceId: USER_A.workspaceId,
                ownerUserId: USER_A.userId,
                title: 'Owner Only',
                description: '',
                genre: 'casual',
                style: null,
                status: 'ready',
                cover: null,
                revision: 'rev-42',
                updatedAt: '2026-12-01T00:00:00.000Z',
              }
            : null,
        searchProjects: async () => [],
      },
    });
    await assert.rejects(
      () => ownerOnlyPlay.resolvePreviewUrl({ auth: peerInWorkspaceA, gameId: 'draft-game-a' }),
      (err: unknown) => isCloudError(err) && err.status === 403,
    );
    const wrongWidToken = signGamePreviewToken(
      { gameId: 'draft-game-a', kind: 'project', revision: 'rev-42', workspaceId: USER_B.workspaceId, userId: USER_A.userId },
      SECRET,
    );
    await assert.rejects(
      () =>
        ownerOnlyPlay.servePlayFile({
          gameId: 'draft-game-a',
          relativePath: 'index.html',
          isolatedPreview: true,
          auth: null,
          previewToken: verifyGamePreviewToken(wrongWidToken.token, SECRET),
          query: {},
        }),
      (err: unknown) => isCloudError(err) && err.status === 403,
    );
    const wrongUidToken = signGamePreviewToken(
      { gameId: 'draft-game-a', kind: 'project', revision: 'rev-42', workspaceId: USER_A.workspaceId, userId: USER_B.userId },
      SECRET,
    );
    await assert.rejects(
      () =>
        ownerOnlyPlay.servePlayFile({
          gameId: 'draft-game-a',
          relativePath: 'index.html',
          isolatedPreview: true,
          auth: null,
          previewToken: verifyGamePreviewToken(wrongUidToken.token, SECRET),
          query: {},
        }),
      (err: unknown) => isCloudError(err) && err.status === 403,
    );

    // 3. Anonymous POST /:id/load-reset is rejected with 401
    const app = mountPlayApp(ownerOnlyPlay);
    const anonReset = await app.request(`${APP_ORIGIN}/motion-api/games/draft-game-a/load-reset`, {
      method: 'POST',
    });
    assert.equal(anonReset.status, 401);

    // 4. ENOTDIR returns 404 (not 500), weak/multi-ETag If-None-Match returns 304, symlinked bundle root returns 400
    const tempRoot = await mkdtemp(path.join(tmpdir(), 'opengame-disk-hardening-'));
    try {
      const realTpl = path.join(tempRoot, 'disk-game');
      await mkdir(realTpl, { recursive: true });
      await writeFile(path.join(realTpl, 'game.json'), JSON.stringify({ id: 'disk-game', title: 'Disk Game' }));
      await writeFile(path.join(realTpl, 'index.html'), '<!doctype html><html><body>ok</body></html>');
      await writeFile(path.join(realTpl, 'cover.webp'), Buffer.from('RIFFWEBPDATA'));

      const externalTarget = path.join(tempRoot, 'external-dir');
      await mkdir(externalTarget, { recursive: true });
      await writeFile(path.join(externalTarget, 'game.json'), JSON.stringify({ id: 'sym-game', title: 'Sym' }));
      await writeFile(path.join(externalTarget, 'index.html'), '<!doctype html><html><body>sym</body></html>');
      await symlink(externalTarget, path.join(tempRoot, 'sym-game'));

      const diskPlay = new GamePlayService({
        sources: [new BuiltinTemplateGameSource({ templatesRoot: tempRoot, cacheDir: null })],
        tokenSecret: SECRET,
        appOrigin: APP_ORIGIN,
        previewOrigin: PREVIEW_ORIGIN,
      });
      const diskApp = mountPlayApp(diskPlay);

      // Traversing through an existing file (`cover.webp/extra`) triggers ENOTDIR -> 404 (not 500)
      const enotdirRes = await diskApp.request(`${APP_ORIGIN}/motion-api/games/disk-game/play/cover.webp/extra`);
      assert.equal(enotdirRes.status, 404);

      // Weak ETag and multi-ETag list return 304
      const coverRes = await diskApp.request(`${APP_ORIGIN}/motion-api/games/disk-game/play/cover.webp`);
      assert.equal(coverRes.status, 200);
      const etag = coverRes.headers.get('etag');
      assert.ok(etag);
      const weakNotMod = await diskApp.request(`${APP_ORIGIN}/motion-api/games/disk-game/play/cover.webp`, {
        headers: { 'If-None-Match': `W/${etag}` },
      });
      assert.equal(weakNotMod.status, 304);
      const listNotMod = await diskApp.request(`${APP_ORIGIN}/motion-api/games/disk-game/play/cover.webp`, {
        headers: { 'If-None-Match': `"stale-etag", ${etag}` },
      });
      assert.equal(listNotMod.status, 304);

      // Symlinked template root is rejected cleanly (never followed)
      const symRes = await diskApp.request(`${APP_ORIGIN}/motion-api/games/sym-game/play/index.html`);
      assert.equal(symRes.status, 404);
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('pins preview bridge and audio bridge postMessage parentOrigin to appOrigin on isolated preview frames', async () => {
    const projectSource = new FakeDraftSource();
    const play = new GamePlayService({
      sources: [projectSource],
      tokenSecret: SECRET,
      appOrigin: APP_ORIGIN,
      previewOrigin: PREVIEW_ORIGIN,
    });
    const resolved = await play.resolvePreviewUrl({
      auth: USER_A,
      gameId: 'draft-game-a',
      kind: 'project',
    });
    const app = mountPlayApp(play);

    // Isolated preview origin response pins PARENT_ORIGIN to APP_ORIGIN in both preview and audio bridges.
    const isolatedRes = await app.request(`${resolved.url}&omBridge=omb_isolated1234&audioBridge=1`);
    assert.equal(isolatedRes.status, 200);
    const isolatedHtml = await isolatedRes.text();
    assert.ok(isolatedHtml.includes(`var PARENT_ORIGIN = "${APP_ORIGIN}";`));
    assert.ok(isolatedHtml.includes(`var parentOrigin="${APP_ORIGIN}";`));
    const bridgeScript = /<script data-om-preview-bridge>\s*([\s\S]*?)\s*<\/script>/.exec(isolatedHtml);
    assert.ok(bridgeScript?.[1]);
    assert.doesNotThrow(() => new Function(bridgeScript![1]));
    const audioScript = /<script data-om-game-audio-bridge>\s*([\s\S]*?)\s*<\/script>/.exec(isolatedHtml);
    assert.ok(audioScript?.[1]);
    assert.doesNotThrow(() => new Function(audioScript![1]));

    // Non-isolated same-origin play keeps wildcard fallback for opaque sandboxes without allow-same-origin.
    const sameOriginRes = await app.request(
      `${APP_ORIGIN}/motion-api/games/draft-game-a/play/index.html?omBridge=omb_local12345&audioBridge=1`,
      { headers: { 'x-test-user': 'user-a' } },
    );
    assert.equal(sameOriginRes.status, 200);
    const sameOriginHtml = await sameOriginRes.text();
    assert.ok(sameOriginHtml.includes('var PARENT_ORIGIN = "";'));
    assert.ok(sameOriginHtml.includes('var parentOrigin="";'));
  });

  it('edge-caches and hot-caches public template assets like cover.webp while keeping entry HTML and shares edge-no-store', async () => {
    let readCount = 0;
    const coverBytes = Buffer.from('RIFFxxxxWEBPVP8 fake-cover-payload');
    const templateSource = {
      kind: 'template' as const,
      async resolveEntry(gameId: string) {
        if (gameId !== 'dream-kitchen-chef') return null;
        return { id: gameId, kind: 'template' as const, revision: 'rev-tpl-1' };
      },
      async readFile(_gameId: string, relPath: string) {
        readCount += 1;
        if (relPath === 'cover.webp') {
          return { path: relPath, revision: 'rev-tpl-1', data: coverBytes, mime: 'image/webp', etag: '"cover-v1"' };
        }
        if (relPath === 'index.html') {
          return {
            path: relPath,
            revision: 'rev-tpl-1',
            data: Buffer.from('<!doctype html><html><body>ok</body></html>'),
            mime: 'text/html; charset=utf-8',
            etag: '"html-v1"',
          };
        }
        return null;
      },
    };
    const play = new GamePlayService({
      sources: [templateSource],
      tokenSecret: SECRET,
      appOrigin: APP_ORIGIN,
    });
    const app = mountPlayApp(play);

    // 1. Public template cover gets edge-cacheable headers (no CDN no-store) and populates the in-memory hot LRU.
    const first = await app.request(`${APP_ORIGIN}/motion-api/games/dream-kitchen-chef/play/cover.webp`);
    assert.equal(first.status, 200);
    assert.equal(
      first.headers.get('cache-control'),
      'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
    );
    assert.equal(first.headers.get('cdn-cache-control'), null);
    assert.equal(first.headers.get('cloudflare-cdn-cache-control'), null);
    assert.equal(readCount, 1);

    // 2. Second request (including distinct untrusted ?rev= query params) hits the in-memory hot cache without touching the source again.
    const second = await app.request(`${APP_ORIGIN}/motion-api/games/dream-kitchen-chef/play/cover.webp`);
    assert.equal(second.status, 200);
    const withClientRevA = await app.request(`${APP_ORIGIN}/motion-api/games/dream-kitchen-chef/play/cover.webp?rev=random-a`);
    assert.equal(withClientRevA.status, 200);
    const withClientRevB = await app.request(`${APP_ORIGIN}/motion-api/games/dream-kitchen-chef/play/cover.webp?rev=random-b`);
    assert.equal(withClientRevB.status, 200);
    assert.equal(readCount, 1);

    // 3. Entry HTML on the same template still stays no-store + edge no-store.
    const html = await app.request(`${APP_ORIGIN}/motion-api/games/dream-kitchen-chef/play/index.html`);
    assert.equal(html.status, 200);
    assert.equal(html.headers.get('cache-control'), 'no-store, no-transform');
    assert.equal(html.headers.get('cdn-cache-control'), 'no-store');
    assert.equal(html.headers.get('cloudflare-cdn-cache-control'), 'no-store');
  });

  it('browser-caches revision-pinned project subresources while keeping edge no-store and unpinned/entry no-store (OPEND-7591)', async () => {
    const draftSource: GamePlayContentSource = {
      kind: 'project',
      async resolveEntry(gameId: string) {
        if (gameId !== 'draft-game-a') return null;
        return {
          id: 'draft-game-a',
          kind: 'project',
          revision: 'rev-42',
          workspaceId: USER_A.workspaceId,
          ownerUserId: USER_A.userId,
          title: 'Private Draft A',
        };
      },
      async readFile(gameId: string, relPath: string, options?: { revision?: string }) {
        if (gameId !== 'draft-game-a') return null;
        const revision = options?.revision ?? 'rev-42';
        if (relPath === 'index.html') {
          return { path: relPath, data: Buffer.from('<!doctype html><html><body>ok</body></html>'), mime: 'text/html; charset=utf-8', etag: '"html-42"', revision };
        }
        if (relPath === 'app.js') {
          return { path: relPath, data: Buffer.from('window.__game = 1;'), mime: 'text/javascript; charset=utf-8', etag: '"js-42"', revision };
        }
        if (relPath === 'icon.svg') {
          return { path: relPath, data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), mime: 'image/svg+xml', etag: '"svg-42"', revision };
        }
        return null;
      },
    };
    const play = new GamePlayService({
      sources: [draftSource],
      tokenSecret: SECRET,
      appOrigin: APP_ORIGIN,
      previewOrigin: PREVIEW_ORIGIN,
    });
    const app = mountPlayApp(play);

    // 1. Tokenized isolated preview subresource is revision-pinned -> private immutable browser cache, edge no-store, ETag 304.
    const previewRes = await app.request(`${APP_ORIGIN}/motion-api/games/draft-game-a/preview-url`, {
      headers: { 'x-test-user': 'user-a' },
    });
    assert.equal(previewRes.status, 200);
    const { url } = await previewRes.json() as { url: string };

    const tokenJsRes = await app.request(new URL('./app.js', url).href);
    assert.equal(tokenJsRes.status, 200);
    assert.equal(tokenJsRes.headers.get('cache-control'), 'private, max-age=3600, immutable');
    assert.equal(tokenJsRes.headers.get('cdn-cache-control'), 'no-store');
    assert.equal(tokenJsRes.headers.get('cloudflare-cdn-cache-control'), 'no-store');
    const jsEtag = tokenJsRes.headers.get('etag');
    assert.ok(jsEtag);
    const tokenJs304 = await app.request(new URL('./app.js', url).href, {
      headers: { 'if-none-match': jsEtag },
    });
    assert.equal(tokenJs304.status, 304);

    // Entry HTML and executable SVG remain strictly no-store + edge no-store.
    const tokenHtmlRes = await app.request(url);
    assert.equal(tokenHtmlRes.status, 200);
    assert.equal(tokenHtmlRes.headers.get('cache-control'), 'no-store, no-transform');
    assert.equal(tokenHtmlRes.headers.get('cdn-cache-control'), 'no-store');

    const tokenSvgRes = await app.request(new URL('./icon.svg', url).href);
    assert.equal(tokenSvgRes.status, 200);
    assert.equal(tokenSvgRes.headers.get('cache-control'), 'no-store');
    assert.equal(tokenSvgRes.headers.get('cdn-cache-control'), 'no-store');

    // 2. Path-revision-pinned non-isolated project subresource (`/.revision/<rev>/...`) gets private immutable browser cache
    // with `Vary: Cookie, Authorization` (preventing cross-session cache reuse) + edge no-store.
    const pathRevJsRes = await app.request(
      `${APP_ORIGIN}/motion-api/games/draft-game-a/play/.revision/rev-42/app.js`,
      { headers: { 'x-test-user': 'user-a' } },
    );
    assert.equal(pathRevJsRes.status, 200);
    assert.equal(pathRevJsRes.headers.get('cache-control'), 'private, max-age=3600, immutable');
    assert.equal(pathRevJsRes.headers.get('vary'), 'Cookie, Authorization');
    assert.equal(pathRevJsRes.headers.get('cdn-cache-control'), 'no-store');
    assert.equal(pathRevJsRes.headers.get('cloudflare-cdn-cache-control'), 'no-store');

    // 3. Mismatched path revision vs preview token revision is rejected with 400 (never cached under a wrong revision URL).
    const tokenMatch = /\/~t\/([^/]+)\//.exec(url);
    assert.ok(tokenMatch?.[1]);
    const signedToken = decodeURIComponent(tokenMatch[1]);
    const mismatchRes = await app.request(
      `${APP_ORIGIN}/motion-api/games/draft-game-a/play/.revision/rev-999/app.js?gpt=${encodeURIComponent(signedToken)}`,
    );
    assert.equal(mismatchRes.status, 400);

    // 4. Header-only preview token on an unversioned URL remains strictly no-store (URL does not pin revision).
    const headerTokenJsRes = await app.request(
      `${APP_ORIGIN}/motion-api/games/draft-game-a/play/app.js`,
      { headers: { 'x-opengame-preview-token': signedToken } },
    );
    assert.equal(headerTokenJsRes.status, 200);
    assert.equal(headerTokenJsRes.headers.get('cache-control'), 'no-store');
    assert.equal(headerTokenJsRes.headers.get('cdn-cache-control'), 'no-store');

    // 5. Unpinned mutable project subresource (even with untrusted ?rev= query) remains strictly no-store.
    const unpinnedJsRes = await app.request(
      `${APP_ORIGIN}/motion-api/games/draft-game-a/play/app.js?rev=rev-42`,
      { headers: { 'x-test-user': 'user-a' } },
    );
    assert.equal(unpinnedJsRes.status, 200);
    assert.equal(unpinnedJsRes.headers.get('cache-control'), 'no-store');
    assert.equal(unpinnedJsRes.headers.get('cdn-cache-control'), 'no-store');
  });

  it('hot-caches and coalesces isolated-origin publication-pinned template assets (OPEND-7591)', async () => {
    const pubId = '11111111-1111-4111-8111-111111111111';
    let readCount = 0;
    let releaseRead!: () => void;
    const gate = new Promise<void>(resolve => { releaseRead = resolve; });
    const templateSource = {
      kind: 'template' as const,
      async resolveEntry(gameId: string, opts?: { templatePublicationId?: string }) {
        if (gameId !== 'dream-kitchen-chef' || opts?.templatePublicationId !== pubId) return null;
        return { id: gameId, kind: 'template' as const, revision: pubId, templatePublicationId: pubId };
      },
      async readFile(_gameId: string, relPath: string) {
        readCount += 1;
        await gate;
        if (relPath === 'engine.js') {
          return { path: relPath, revision: pubId, data: Buffer.from('window.engine = 1;'), mime: 'text/javascript; charset=utf-8', etag: '"eng-v1"' };
        }
        return null;
      },
    };
    const play = new GamePlayService({
      sources: [templateSource],
      tokenSecret: SECRET,
      appOrigin: APP_ORIGIN,
      previewOrigin: PREVIEW_ORIGIN,
    });
    const app = mountPlayApp(play);

    const url = `${PREVIEW_ORIGIN}/motion-api/games/dream-kitchen-chef/play/.publication/${pubId}/engine.js`;
    const p1 = app.request(url);
    const p2 = app.request(url);
    releaseRead();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(readCount, 1, 'concurrent isolated-origin pinned asset requests coalesce into one source read');
    assert.equal(r1.headers.get('cache-control'), 'public, max-age=86400, s-maxage=604800, immutable');
    assert.equal(r1.headers.get('cdn-cache-control'), null);

    // Subsequent hit serves directly from the in-memory hot LRU without touching the source.
    const r3 = await app.request(url);
    assert.equal(r3.status, 200);
    assert.equal(readCount, 1);
  });
});

it('keeps public card lists scoped to locale, publication and live visibility without mutating details', async t => {
  const summary = {
    id: 'space-race', title: 'Race', source: 'template', status: 'published', genre: 'racing',
    style: null, setting: null, multiplayer: false, maxPlayers: 1, cover: null, playUrl: '/play/space-race',
    plays: 0, likes: 0, dislikes: 0, reaction: 0, favorite: false, remixOf: null,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  } as const;
  const card: GameCard = {
    ...summary, description: 'Speed', controls: 'Tap',
    i18n: { en: { title: 'Race' }, fr: { title: 'Course', description: 'Vitesse' }, de: { title: 'Rennen' } },
  };
  const gameIds = new Set([card.id]);
  const root = { dir: '', fromPrism: true, publicationId: 'first', gameIds, cards: new Map([[card.id, card]]) };
  const source = new BuiltinTemplateGameSource({ cacheDir: null, resolveTemplatesRoot: async () => root });
  const catalog = new PublicGameCatalog(source);
  const original = JSON.stringify(await source.catalog());
  // Hold a completed visibility read while a later request observes a delisting.
  const snapshot = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const read = source.catalog.bind(source);
  const reads = t.mock.method(source, 'catalog', async () => {
    const result = await read();
    snapshot.resolve();
    await release.promise;
    return result;
  }, { times: 1 });
  const first = catalog.cardList('en');
  await snapshot.promise;
  gameIds.clear();
  const later = catalog.cardList(' EN ');
  release.resolve();
  await first;
  assert.deepEqual(JSON.parse(await later).games, []);
  assert.deepEqual(JSON.parse(await catalog.cardList('en')).games, []);
  reads.mock.restore();
  gameIds.add(card.id);
  const [french, alias] = await Promise.all([catalog.cardList('fr'), catalog.cardList(' FR ')]);
  assert.equal(alias, french);
  assert.deepEqual(JSON.parse(await catalog.cardList('unsupported')).games, JSON.parse(await catalog.cardList('en')).games);
  assert.deepEqual(JSON.parse(french).games, [{
    ...summary, i18n: { fr: { title: 'Course' } },
  }]);
  assert.equal(await catalog.cardList('fr'), french);
  assert.deepEqual(JSON.parse(await catalog.cardList('de')).games[0].i18n, { de: { title: 'Rennen' } });
  assert.equal(JSON.stringify(await source.catalog()), original);
  gameIds.clear();
  assert.deepEqual(JSON.parse(await catalog.cardList('fr')).games, []);
  root.publicationId = 'second';
  gameIds.add(card.id);
  root.cards.set(card.id, { ...card, title: 'New race' });
  assert.equal(JSON.parse(await catalog.cardList('fr')).games[0].title, 'New race');

  // Oversized projections are served but never retained.
  root.publicationId = 'third';
  const large = { ...card, title: '跑'.repeat(200_000) };
  root.cards.set(card.id, large);
  assert.equal(JSON.parse(await catalog.cardList('fr')).games[0].title, large.title);
  large.title = 'Smaller';
  assert.equal(JSON.parse(await catalog.cardList('fr')).games[0].title, large.title);
});

it('PublicGameCatalog.cards batches up to 24 public cards in requested order with locale slimming', async () => {
  const makeCard = (id: string, title: string, frTitle: string): GameCard => ({
    id, title, description: 'Desc', controls: 'Tap', source: 'template', status: 'published', genre: 'racing',
    style: null, setting: null, multiplayer: false, maxPlayers: 1, cover: `/covers/${id}.webp`, playUrl: `/play/${id}`,
    plays: 0, likes: 0, dislikes: 0, reaction: 0, favorite: false, remixOf: null,
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    i18n: { en: { title }, fr: { title: frTitle, description: 'Fr' }, de: { title: `DE ${title}` } },
  });
  const cards = new Map<string, GameCard>();
  const ids = new Set<string>();
  for (let i = 1; i <= 30; i++) {
    const id = `game-${i}`;
    ids.add(id);
    cards.set(id, makeCard(id, `Game ${i}`, `Jeu ${i}`));
  }
  const source = new BuiltinTemplateGameSource({
    cacheDir: null,
    resolveTemplatesRoot: async () => ({ dir: '', fromPrism: true, publicationId: 'batch-1', gameIds: ids, cards }),
  });
  const catalog = new PublicGameCatalog(source);
  const app = new Hono();
  app.get('/games/cards', c => catalog.cards(c));

  const emptyRes = await app.request('/games/cards');
  assert.equal(emptyRes.status, 200);
  assert.match(emptyRes.headers.get('cache-control') ?? '', /^public,\s*max-age=60/);
  assert.deepEqual(await emptyRes.json(), { games: [] });

  const orderedRes = await app.request('/games/cards?ids=game-3,game-1,game-3,missing-id&locale=fr');
  assert.equal(orderedRes.status, 200);
  const orderedBody = await orderedRes.json() as { games: GameCard[] };
  assert.deepEqual(orderedBody.games.map(g => g.id), ['game-3', 'game-1']);
  assert.deepEqual(Object.keys(orderedBody.games[0].i18n ?? {}), ['fr']);

  const manyIds = Array.from({ length: 30 }, (_, i) => `game-${i + 1}`).join(',');
  const cappedRes = await app.request(`/games/cards?ids=${manyIds}&locale=en`);
  const cappedBody = await cappedRes.json() as { games: GameCard[] };
  assert.equal(cappedBody.games.length, 24);
});
