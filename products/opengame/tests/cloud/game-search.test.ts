import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import type { AuthEnv } from '../../src/auth/index.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { createGamesRouter } from '../../src/routes/games/index.ts';
import { createGameSearchRoutes } from '../../src/routes/games/search.ts';
import { BuiltinTemplateGameSource, GamePlayService } from '../../src/services/game-play-service.ts';
import type { GameProjectRecord, GameTemplateSearchRecord } from '../../src/services/game-ports.ts';
import {
  CatalogGameTemplateSearchPort,
  CloudUserGameProjectReadPort,
  GameSearchService,
  InMemoryGameProjectReadPort,
} from '../../src/services/game-search-service.ts';
import { cloudDataDir } from '../../shared/cloud-data-dir.ts';
import { diskGameRecords } from '../../src/services/disk-game-records.ts';
import type { GameCard } from '../../shared/game-contract.ts';

const WS_A = '11111111-1111-4111-8111-111111111111';
const WS_B = '22222222-2222-4222-8222-222222222222';
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function makeAuth(workspaceId: string, userId: string): AuthContext {
  return {
    userId,
    workspaceId,
    role: 'owner',
    scopes: ['projects:read'],
    authMode: 'oidc',
    authMethod: 'session_cookie',
    email: `${userId.slice(0, 6)}@example.test`,
  };
}

function makeTemplateCard(overrides: Partial<GameCard> & Pick<GameCard, 'id' | 'title'>): GameCard {
  return {
    description: 'Official playable arcade template',
    genre: 'casual',
    style: '3d',
    setting: null,
    multiplayer: false,
    maxPlayers: 1,
    status: 'published',
    cover: `/motion-api/games/${overrides.id}/play/cover.webp`,
    playUrl: `/motion-api/games/${overrides.id}/play/index.html`,
    plays: 120,
    likes: 12,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    remixOf: null,
    controls: '',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-20T00:00:00.000Z',
    ...overrides,
  };
}

describe('GameSearchService + CatalogGameTemplateSearchPort + CloudUserGameProjectReadPort', () => {
  it('searches official Prism templates and embeddable external community games across English, Chinese, and author fields', async () => {
    const pubId = '12345678-1234-4123-8123-123456789abc';
    const catalogPort = new CatalogGameTemplateSearchPort({
      loadCatalog: async () => ({
        games: [
          makeTemplateCard({
            id: 'catch-fish',
            title: 'Catch Fish',
            description: 'Hook drifting ocean fish with crisp timing.',
            genre: 'casual', genreId: 'puzzle', tagIds: ['format-2d'], badges: ['featured'],
            templatePublicationId: pubId,
            i18n: { 'zh-CN': { title: '捉鱼达人', description: '精准时机钓起深海鱼群。' } },
          }),
          makeTemplateCard({
            id: 'daily-drift-3d',
            title: 'Daily Drift 3D',
            description: 'Neon night street drifting.',
            genre: 'racing',
            templatePublicationId: pubId,
            status: 'published',
          }),
          // Draft template must be filtered out as unlisted.
          makeTemplateCard({
            id: 'hidden-draft-tpl',
            title: 'Hidden Draft Template',
            status: 'draft',
          }),
        ],
      }),
      includeCommunity: true,
    });

    const service = new GameSearchService({ templates: catalogPort });

    // 1. Official Prism template search by Chinese i18n title preserves templatePublicationId.
    const officialZh = await service.search({ auth: null, query: '捉鱼达人', scope: 'all', limit: 12 });
    assert.equal(officialZh.projects.length, 0);
    assert.equal(officialZh.templates[0]?.id, 'catch-fish');
    assert.equal(officialZh.templates[0]?.source, 'template');
    assert.equal(officialZh.templates[0]?.templatePublicationId, pubId);

    const localized = await service.search({ auth: null, query: 'Quebra-cabeça', scope: 'templates', limit: 1 });
    assert.equal(localized.templates[0]?.id, 'catch-fish');
    assert.equal(localized.templates[0].genreId, 'puzzle');
    assert.deepEqual(localized.templates[0].tagIds, ['format-2d']);
    assert.deepEqual(localized.templates[0].badges, ['featured']);

    // 2. Community external showcase game search by Chinese title returns source='community' + external metadata.
    const communityZh = await service.search({ auth: null, query: '小王子', scope: 'all', limit: 12 });
    const littlePrince = communityZh.templates.find((item) => item.id === 'community-little-prince');
    assert.ok(littlePrince, 'expected community-little-prince in search results');
    assert.equal(littlePrince.source, 'community');
    assert.equal(littlePrince.external?.url, 'https://littleprince.dev/');
    assert.equal(littlePrince.external?.author, '@Saccc_c');
    assert.equal(littlePrince.external?.embeddable, true);

    // 3. Non-embeddable community entries (e.g. saltline) and draft templates are never listed.
    const hiddenRes = await service.search({ auth: null, query: 'Hidden Draft', scope: 'all', limit: 12 });
    assert.equal(hiddenRes.templates.some((item) => item.id === 'hidden-draft-tpl'), false);
    const nonEmbedRes = await service.search({ auth: null, query: 'Saltline', scope: 'all', limit: 12 });
    assert.equal(nonEmbedRes.templates.some((item) => item.id === 'community-saltline'), false);
  });

  it('enforces OPEND-6094 per-user isolation on disk, Shelf binding verification, and symlink rejection', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'opengame-search-test-'));
    try {
      const ownerA = { workspaceId: WS_A, userId: USER_A };
      const ownerB = { workspaceId: WS_A, userId: USER_B };
      const ownerAOtherWs = { workspaceId: WS_B, userId: USER_A };

      const writeUserGame = async (
        owner: { workspaceId: string; userId: string },
        gameId: string,
        meta: Record<string, unknown>,
      ) => {
        const dir = path.join(cloudDataDir(tmpRoot, owner), 'games', gameId);
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, 'game.json'), JSON.stringify(meta), 'utf8');
      };

      // User A: valid Shelf game + valid disk draft + forged Shelf game (binding mismatch) + traversal cover.
      await writeUserGame(ownerA, 'star-runner', {
        id: 'star-runner',
        title: 'Star Runner',
        description: 'User A neon runner draft',
        genre: 'platformer',
        style: 'pixel',
        status: 'ready',
        source: 'mine',
        cover: 'cover.png',
        shelfProjectId: 'shelf-valid-1',
        updatedAt: '2026-12-02T10:00:00.000Z',
      });
      await writeUserGame(ownerA, 'disk-puzzle', {
        id: 'disk-puzzle',
        title: 'Disk Puzzle',
        description: 'Pre-shelf local disk game',
        genre: 'casual',
        status: 'draft',
        source: 'mine',
        cover: 'javascript:alert(1)',
        updatedAt: '2026-12-02T09:00:00.000Z',
      });
      await writeUserGame(ownerA, 'slash-cover-puzzle', {
        id: 'slash-cover-puzzle',
        title: 'Slash Cover Puzzle',
        genre: 'casual',
        status: 'draft',
        source: 'mine',
        cover: '//evil.example/cover.png',
        updatedAt: '2026-12-02T08:00:00.000Z',
      });
      await writeUserGame(ownerA, 'traversal-cover-puzzle', {
        id: 'traversal-cover-puzzle',
        title: 'Traversal Cover Puzzle',
        genre: 'casual',
        status: 'draft',
        source: 'mine',
        cover: '../cover.png',
        updatedAt: '2026-12-02T07:00:00.000Z',
      });
      // Malformed JSON array must be rejected instead of producing a synthetic entry.
      const arrayGameDir = path.join(cloudDataDir(tmpRoot, ownerA), 'games', 'array-json-game');
      await mkdir(arrayGameDir, { recursive: true });
      await writeFile(path.join(arrayGameDir, 'game.json'), '[]', 'utf8');
      await writeUserGame(ownerA, 'forged-shelf', {
        id: 'forged-shelf',
        title: 'Forged Shelf Runner',
        genre: 'platformer',
        status: 'ready',
        source: 'mine',
        shelfProjectId: 'shelf-forged-999',
        updatedAt: '2026-12-02T11:00:00.000Z',
      });

      // Symlinked directory inside User A's games folder pointing to a secret target outside.
      const secretDir = path.join(tmpRoot, 'outside-secret');
      await mkdir(secretDir, { recursive: true });
      await writeFile(
        path.join(secretDir, 'game.json'),
        JSON.stringify({ id: 'linked-secret', title: 'Linked Secret Runner', source: 'mine' }),
        'utf8',
      );
      await symlink(secretDir, path.join(cloudDataDir(tmpRoot, ownerA), 'games', 'linked-secret'));

      // User B in the SAME workspace WS_A (teammate) — must NEVER be visible to User A.
      await writeUserGame(ownerB, 'teammate-runner', {
        id: 'teammate-runner',
        title: 'Teammate Secret Runner',
        description: 'Should never leak to User A in same workspace',
        genre: 'platformer',
        status: 'ready',
        source: 'mine',
        updatedAt: '2026-12-02T12:00:00.000Z',
      });

      // User A in a DIFFERENT workspace WS_B — must not leak into WS_A search.
      await writeUserGame(ownerAOtherWs, 'other-ws-runner', {
        id: 'other-ws-runner',
        title: 'Other Workspace Runner',
        genre: 'platformer',
        status: 'ready',
        source: 'mine',
        updatedAt: '2026-12-02T12:00:00.000Z',
      });

      const projectPort = new CloudUserGameProjectReadPort({
        games: diskGameRecords(tmpRoot),
        getShelfBinding: async (owner, gameId) => {
          if (owner.workspaceId === WS_A && owner.userId === USER_A && gameId === 'star-runner') {
            return 'shelf-valid-1';
          }
          return undefined;
        },
      });

      const emptyTemplates = new CatalogGameTemplateSearchPort({
        loadCatalog: async () => ({ games: [] }),
        includeCommunity: false,
      });
      const service = new GameSearchService({
        templates: emptyTemplates,
        projects: projectPort,
      });

      const userAResult = await service.search({
        auth: makeAuth(WS_A, USER_A),
        query: '',
        scope: 'projects',
        limit: 12,
      });
      assert.deepEqual(
        userAResult.projects.map((p) => p.id),
        ['star-runner', 'disk-puzzle', 'slash-cover-puzzle', 'traversal-cover-puzzle'],
      );
      assert.equal(
        userAResult.projects[0]?.cover,
        `/motion-api/games/star-runner/play/cover.png?updatedAt=${encodeURIComponent('2026-12-02T10:00:00.000Z')}`,
      );
      assert.equal(userAResult.projects[1]?.cover, null);
      assert.equal(userAResult.projects[2]?.cover, null);
      assert.equal(userAResult.projects[3]?.cover, null);

      const traversalProject = await projectPort.getProject(makeAuth(WS_A, USER_A), 'traversal-cover-puzzle');
      assert.equal(traversalProject?.id, 'traversal-cover-puzzle');
      assert.equal(traversalProject?.cover, null);

      const userBResult = await service.search({
        auth: makeAuth(WS_A, USER_B),
        query: 'runner',
        scope: 'projects',
        limit: 12,
      });
      assert.deepEqual(
        userBResult.projects.map((p) => p.id),
        ['teammate-runner'],
      );

      // Guest never sees private projects.
      const guestResult = await service.search({
        auth: null,
        query: 'runner',
        scope: 'all',
        limit: 12,
      });
      assert.deepEqual(guestResult.projects, []);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('applies defense-in-depth owner-only filtering even if a custom port returns teammate records', async () => {
    const records: GameProjectRecord[] = [
      {
        id: 'mine-1',
        workspaceId: WS_A,
        ownerUserId: USER_A,
        title: 'My Dragon Quest',
        description: 'Owned by A',
        genre: 'story',
        style: 'pixel',
        status: 'ready',
        cover: null,
        revision: 'r1',
        updatedAt: '2026-12-02T10:00:00.000Z',
      },
      {
        id: 'teammate-1',
        workspaceId: WS_A,
        ownerUserId: USER_B,
        title: 'Teammate Dragon Quest',
        description: 'Owned by B in same workspace',
        genre: 'story',
        style: 'pixel',
        status: 'ready',
        cover: null,
        revision: 'r1',
        updatedAt: '2026-12-02T11:00:00.000Z',
      },
    ];
    // Simulate a buggy port that returns workspace-member records without owner check.
    const leakyPort = new InMemoryGameProjectReadPort(records, 'workspace-member');
    const templatesPort = {
      listTemplates: async (): Promise<readonly GameTemplateSearchRecord[]> => [],
      getTemplate: async () => null,
      searchTemplates: async (): Promise<readonly GameTemplateSearchRecord[]> => [
        {
          id: 'unlisted-secret',
          title: 'Unlisted Dragon',
          description: 'Should be stripped by defense-in-depth listed filter',
          genre: 'story',
          style: null,
          cover: null,
          listed: false,
          source: 'template',
        },
        {
          id: 'community-xss',
          title: 'XSS Dragon',
          description: 'Dangerous URI scheme must be blocked',
          genre: 'story',
          style: null,
          cover: null,
          listed: true,
          source: 'community',
          external: {
            url: 'javascript:alert(1)',
            author: '@attacker',
            postUrl: 'javascript:alert(2)',
            model: 'Unknown',
            embeddable: true,
          },
        },
      ],
    };

    const service = new GameSearchService({
      templates: templatesPort,
      projects: leakyPort,
    });
    const res = await service.search({
      auth: makeAuth(WS_A, USER_A),
      query: 'dragon',
      scope: 'all',
      limit: 12,
    });
    assert.deepEqual(res.projects.map((p) => p.id), ['mine-1']);
    assert.deepEqual(res.templates, []);
  });
});

describe('Game search HTTP route & createGamesRouter precedence', () => {
  it('serves GET /search before /:id/* with private no-store cache headers and strict parameter validation', async () => {
    const search = new GameSearchService({
      templates: new CatalogGameTemplateSearchPort({
        loadCatalog: async () => ({
          games: [makeTemplateCard({ id: 'catch-fish', title: 'Catch Fish' })],
        }),
        includeCommunity: true,
      }),
      projects: new InMemoryGameProjectReadPort([
        {
          id: 'proj-alpha',
          workspaceId: WS_A,
          ownerUserId: USER_A,
          title: 'Alpha Fish',
          description: 'My project',
          genre: 'casual',
          style: null,
          status: 'draft',
          cover: null,
          revision: 'r1',
          updatedAt: '2026-12-02T10:00:00.000Z',
        },
      ]),
    });

    const play = new GamePlayService({
      sources: [new BuiltinTemplateGameSource({ cacheDir: null })],
      tokenSecret: 'a'.repeat(32),
      appOrigin: 'https://app.example.test',
    });

    const gamesRouter = createGamesRouter({
      play,
      search,
      optionalAuth: async (c, next) => {
        if (c.req.header('x-test-user') === 'user-a') {
          c.set('auth', makeAuth(WS_A, USER_A));
        }
        await next();
      },
    });

    const app = new Hono<AuthEnv>();
    app.route('/motion-api/games', gamesRouter);
    app.route('/cloud-api/games', gamesRouter);

    // Dual-prefix check (guest)
    for (const prefix of ['/motion-api/games', '/cloud-api/games']) {
      const res = await app.request(`${prefix}/search?q=fish&limit=5`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'private, no-store');
      const body = (await res.json()) as { templates: Array<{ id: string }>; projects: unknown[] };
      assert.equal(body.templates[0]?.id, 'catch-fish');
      assert.equal(body.projects.length, 0);
    }

    // Authenticated user gets own project too
    const authedRes = await app.request('/motion-api/games/search?q=fish', {
      headers: { 'x-test-user': 'user-a' },
    });
    assert.equal(authedRes.status, 200);
    const authedBody = (await authedRes.json()) as {
      templates: Array<{ id: string }>;
      projects: Array<{ id: string }>;
    };
    assert.deepEqual(authedBody.projects.map((p) => p.id), ['proj-alpha']);

    // Invalid scope and limit return 400 INVALID_ARGUMENT
    const badScope = await app.request('/motion-api/games/search?scope=invalid');
    assert.equal(badScope.status, 400);
    const badLimit = await app.request('/motion-api/games/search?limit=abc');
    assert.equal(badLimit.status, 400);
    const zeroLimit = await app.request('/motion-api/games/search?limit=0');
    assert.equal(zeroLimit.status, 400);

    // Direct search router also handles scope=templates without calling projects
    const standalone = createGameSearchRoutes({ search });
    const tplOnly = await standalone.request('/search?q=little+prince&scope=templates&limit=3');
    assert.equal(tplOnly.status, 200);
    const tplOnlyBody = (await tplOnly.json()) as { templates: Array<{ id: string; source: string }> };
    assert.equal(tplOnlyBody.templates.some((t) => t.id === 'community-little-prince' && t.source === 'community'), true);
  });
});
