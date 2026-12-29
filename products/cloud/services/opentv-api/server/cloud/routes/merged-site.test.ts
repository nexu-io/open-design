import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import type { Pool } from 'pg';
import { guardApiRequests } from '../../request-guard.ts';
import { verifySameOriginCsrf } from '../auth/identityResolver.ts';
import type { CloudEnv } from '../auth/session.ts';
import { projectMediaUrl, publicSite } from '../public-site.ts';
import { bucketCors } from '../storage/init-s3.ts';
import { adapt } from './adapt/index.ts';

const legacy = 'https://apps.example.org';
const site = 'https://example.org';
const second = 'https://second.example.org';
const env = {
  APP_PUBLIC_ORIGIN: legacy, APP_MERGED_SITE_ORIGIN: site + ', ' + second,
  INTERACTIVE_PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.org', S3_BUCKET: 'tv',
};

function fixture(config: NodeJS.ProcessEnv) {
  const app = new Hono<CloudEnv>();
  const { allowedOrigins, project } = publicSite(config);
  const db = {
    async connect() { return { async query() {}, release() {} }; },
    async query() { return { rows: [{ id: 'cast-1' }] }; },
  } as unknown as Pool;
  app.use('/api/*', guardApiRequests(true, allowedOrigins));
  app.use('/api/opentv/*', project);
  app.use('*', async (c, next) => {
    if (!verifySameOriginCsrf(c, allowedOrigins)) return c.body(null, 403);
    c.set('actor', { appUserId: 'u', workspaceId: 'ws', memberId: 'm', role: 'owner', writable: true });
    c.set('sessionSecret', 'session');
    await next();
  });
  app.route('/api/opentv/remake', adapt(db, async () => {}));
  return app;
}

test('TV projects accepted jobs and library URLs only for a configured single public origin', async () => {
  for (const [config, hint, prefix] of [
    [env, site, '/studio'], [env, '', ''], [env, legacy, ''], [env, site + '.evil', ''], [env, site + ', ' + second, ''],
    [{ ...env, APP_MERGED_SITE_ORIGIN: '' }, site, ''],
    [{ ...env, APP_MERGED_SITE_PAGE_PREFIX: '/apps/work' }, second, '/apps/work'],
  ] as const) {
    const app = fixture(config);
    const headers = { origin: legacy, 'content-type': 'application/json', ...(hint && { 'x-od-public-origin': hint }) };
    const response = await app.request('/api/opentv/remake/cast/generate', { method: 'POST', headers, body: '{"description":"actor"}' });
    assert.equal(response.status, 202);
    const { statusUrl, jobId } = await response.json();
    assert.ok(jobId);
    assert.equal(statusUrl, prefix + '/api/opentv/generation/jobs/' + jobId);
    assert.equal(response.headers.get('location'), statusUrl);
    const library = await app.request('/api/opentv/remake/library', { headers });
    const path = '/api/opentv/remake/library/cast-1/image';
    const image = (await library.json()).items[0].imageUrl;
    assert.equal(image, prefix + path);
    assert.equal(projectMediaUrl(image, prefix, true), path);
    assert.equal(projectMediaUrl('https://cdn.example.org/signed', prefix), 'https://cdn.example.org/signed');
  }
});

test('TV guard, session CSRF and S3 agree on exact origins independently of X-OD-Public-Origin', async () => {
  for (const enabled of [false, true]) {
    const config = { ...env, APP_MERGED_SITE_ORIGIN: enabled ? env.APP_MERGED_SITE_ORIGIN : '' };
    const app = fixture(config);
    const allowed = enabled ? [legacy, site, second] : [legacy];
    assert.deepEqual(bucketCors(config).input.CORSConfiguration?.CORSRules?.[0].AllowedOrigins, allowed);
    for (const origin of [legacy, site, second, site + '/', site + '.evil', 'null', '', env.INTERACTIVE_PREVIEW_PUBLIC_ORIGIN]) {
      const headers = { origin, 'content-type': 'application/json', 'x-od-public-origin': site };
      const res = await app.request('/api/opentv/remake/cast/generate', { method: 'POST', headers, body: '{"description":"actor"}' });
      assert.equal(res.status, allowed.includes(origin) ? 202 : 403);
    }
  }
});

test('TV rejects unsafe merged origins and path prefixes', () => {
  for (const value of [legacy, 'http://example.org', 'https://*.example.org', 'https://a@b', site + '/..',
    site + '?q', site + '#x', site + ',', env.INTERACTIVE_PREVIEW_PUBLIC_ORIGIN, 'null']) {
    assert.throws(() => publicSite({ ...env, APP_MERGED_SITE_ORIGIN: value }), /APP_MERGED_SITE_ORIGIN/);
  }
  for (const value of ['//host', '/', '/x/../y', '/a?', '/%2f', '/a/', 'studio']) {
    assert.throws(() => publicSite({ ...env, APP_MERGED_SITE_PAGE_PREFIX: value }), /PAGE_PREFIX/);
  }
});

test('a projected draft round trip keeps stored media canonical for the other host', async () => {
  const path = '/api/opentv/remake/adapt/a/media/avatar';
  const draft = { analysisId: 'a', runId: 'r', characters: [{ photoUrl: path }] };
  let stored = JSON.stringify({
    version: 1, analysis: { id: 'a', contactSheetUrl: path }, media: { avatar: 'sha' }, runs: { r: { draft } },
  });
  const db = {
    async connect() { return this; },
    release() {},
    async query(sql: string, params: string[]) {
      if (sql.startsWith('UPDATE tv_adapt_sources')) stored = params[2];
      return { rows: [{ source_id: 'a', run_id: 'r', status: 'drafted', source_text: stored }] };
    },
  } as unknown as Pool;
  const app = new Hono<CloudEnv>();
  app.use('*', publicSite(env).project);
  app.use('*', async (c, next) => {
    c.set('actor', { appUserId: 'u', workspaceId: 'ws', memberId: 'm', role: 'owner', writable: true });
    c.set('sessionSecret', 'session');
    await next();
  });
  app.route('/api/opentv/remake', adapt(db, async () => {}));
  const url = '/api/opentv/remake/adapt/a';
  const headers = { 'x-od-public-origin': site, 'content-type': 'application/json' };
  const detail = await (await app.request(url, { headers })).json();
  assert.equal(detail.analysis.contactSheetUrl, '/studio' + path);
  assert.equal(detail.draft.characters[0].photoUrl, '/studio' + path);
  const save = await app.request(url + '/draft', { method: 'PATCH', headers, body: JSON.stringify(detail.draft) });
  assert.equal(save.status, 200);
  assert.equal((await save.json()).draft.characters[0].photoUrl, '/studio' + path);
  assert.equal((await (await app.request(url)).json()).draft.characters[0].photoUrl, path);
  assert.ok(!stored.includes('/studio/'));
});

test('deploy/Dockerfile.services copies every shared module imported by opentv-studio web', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
  const sharedRoot = path.join(repoRoot, 'shared');
  const sourceExts = new Set(['.ts', '.tsx', '.mts', '.js', '.mjs']);

  const resolveRelative = (fromFile: string, specifier: string): string | null => {
    const base = path.resolve(path.dirname(fromFile), specifier);
    const candidates = [base, ...[...sourceExts].map((ext) => base + ext), ...[...sourceExts].map((ext) => path.join(base, 'index' + ext))];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  };

  const queue: string[] = [path.join(repoRoot, 'packages/opentv-studio/web/vite.config.ts')];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(fullPath);
      else if (sourceExts.has(path.extname(entry.name))) queue.push(fullPath);
    }
  };
  walk(path.join(repoRoot, 'packages/opentv-studio/web/src'));

  const visitedShared = new Set<string>();
  const importedShared = new Set<string>();
  const specifierRe = /(?:from\s+|import\s*\(\s*|import\s+)['"](\.\.?\/[^'"]+)['"]/g;

  while (queue.length > 0) {
    const file = queue.pop()!;
    const content = readFileSync(file, 'utf8');
    specifierRe.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = specifierRe.exec(content)) !== null) {
      const target = resolveRelative(file, match[1]);
      if (!target) continue;
      const rel = path.relative(sharedRoot, target);
      if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
      const normalized = 'shared/' + rel.split(path.sep).join('/');
      importedShared.add(normalized);
      if (!visitedShared.has(target)) {
        visitedShared.add(target);
        queue.push(target);
      }
    }
  }

  assert.ok(importedShared.has('shared/public-base.ts'), 'expected shared/public-base.ts to be discovered');
  assert.ok(importedShared.has('shared/tv-route.ts'), 'expected shared/tv-route.ts to be discovered');

  const dockerfile = readFileSync(path.join(repoRoot, 'deploy/Dockerfile.services'), 'utf8');
  const stageMatch = dockerfile.match(/^FROM\s+\S+\s+AS\s+opentv-studio-build\b[\s\S]*?(?=^FROM\s|(?![\s\S]))/m);
  assert.ok(stageMatch, 'expected opentv-studio-build stage in deploy/Dockerfile.services');
  const stageBody = stageMatch[0];

  const copiedSources = new Set<string>();
  for (const line of stageBody.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!/^COPY\s+/i.test(trimmed)) continue;
    const tokens = trimmed.replace(/^COPY\s+/i, '').split(/\s+/).filter((tok) => tok && !tok.startsWith('--'));
    if (tokens.length < 2) continue;
    for (const src of tokens.slice(0, -1)) {
      copiedSources.add(src.replace(/^\.\//, ''));
    }
  }

  const missing = [...importedShared].filter(
    (sharedFile) => !copiedSources.has('shared') && !copiedSources.has('shared/') && !copiedSources.has(sharedFile),
  );
  assert.deepEqual(
    missing,
    [],
    `opentv-studio-build stage in deploy/Dockerfile.services is missing COPY entries for: ${missing.join(', ')}`,
  );
});
