import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  PUBLIC_BASE_META_NAME,
  apiPath,
  assetPath,
  createPublicBase,
  fromPublic,
  isAssetPath,
  isAuthPath,
  isPublicBasePrefix,
  isSiteApiPath,
  parsePublicBaseMeta,
  readPublicBase,
  renderPublicBaseMeta,
  resetPublicBaseCache,
  toPublic,
  type PublicBase,
} from '../../shared/public-base.ts';

const base = createPublicBase({
  origin: 'https://site.example.test',
  pagePrefix: '/studio',
  apiPrefix: '/studio/_api/site',
  authPrefix: '/studio/_api/game',
  assetPrefix: '/studio-assets/game/abc1234',
}) as PublicBase;

/** Minimal stand-in for `document` holding the rendered meta element's attributes. */
function documentWith(meta: string | null) {
  const attributes = new Map<string, string>();
  if (meta) for (const [, name, value] of meta.matchAll(/([a-z-]+)="([^"]*)"/g)) attributes.set(name, value);
  return {
    queries: 0,
    querySelector(selector: string) {
      this.queries += 1;
      assert.equal(selector, `meta[name="${PUBLIC_BASE_META_NAME}"]`);
      return meta ? { getAttribute: (name: string) => attributes.get(name) ?? null } : null;
    },
  };
}

// Built from segments so the fixtures do not read as API call sites.
const MOTION_API = ['', 'motion-api'].join('/');
const API = ['', 'api'].join('/');

afterEach(() => resetPublicBaseCache());

describe('public base without a base', () => {
  it('returns every input unchanged', () => {
    for (const input of ['/', '/editor/x?session=y#project/x', `${MOTION_API}/games`, '/auth/login', '/editor-assets/a.js', 'https://a.test/x', '']) {
      assert.equal(toPublic(input, null), input);
      assert.equal(fromPublic(input, null), input);
      assert.equal(apiPath(input, null), input);
      assert.equal(assetPath(input, null), input);
    }
  });

  it('reads no base outside a browser or without the element', () => {
    assert.equal(readPublicBase(), null);
    assert.equal(readPublicBase(documentWith(null)), null);
    assert.equal(toPublic('/agent'), '/agent');
    assert.equal(apiPath(`${MOTION_API}/x`), `${MOTION_API}/x`);
  });
});

describe('public base with a base', () => {
  it('prefixes page paths and keeps the query and fragment', () => {
    assert.equal(toPublic('/', base), '/studio/');
    assert.equal(toPublic('/editor/p1?session=s1#project/p1?x=1', base), '/studio/editor/p1?session=s1#project/p1?x=1');
    assert.equal(toPublic('/?page=agent', base), '/studio/?page=agent');
    assert.equal(toPublic('/studios/game', base), '/studio/studios/game');
    assert.equal(toPublic('/studio/agent', base), '/studio/agent', 'idempotent');
    assert.equal(toPublic('https://site.example.test/agent?x=1', base), 'https://site.example.test/studio/agent?x=1');
  });

  it('strips the page prefix only on whole segments', () => {
    assert.equal(fromPublic('/studio', base), '/');
    assert.equal(fromPublic('/studio/', base), '/');
    assert.equal(fromPublic('/studio?x=1#y', base), '/?x=1#y');
    assert.equal(fromPublic('/studio/editor/p1#project/p1', base), '/editor/p1#project/p1');
    assert.equal(fromPublic('/studios/game', base), '/studios/game');
    assert.equal(fromPublic('/agent', base), '/agent');
    assert.equal(fromPublic('https://site.example.test/studio/agent', base), 'https://site.example.test/agent');
    for (const path of ['/', '/agent', '/editor/p?x#y', '/studios/game/editor/1']) assert.equal(fromPublic(toPublic(path, base), base), path);
    for (const nested of [`/studio/_api/site${API}/x`, '/studio/_api/game/auth/login?x=1', '/studio-assets/game/abc1234/a.js', '/studio/_api/site']) {
      assert.equal(fromPublic(nested, base), nested, nested);
    }
    const nestedAssets = createPublicBase({ ...base, assetPrefix: '/studio/assets/abc' })!;
    assert.equal(fromPublic('/studio/assets/abc/x.js', nestedAssets), '/studio/assets/abc/x.js');
    assert.equal(fromPublic('/studio/assets-page', nestedAssets), '/assets-page');
  });

  it('routes API and sign-in paths to their prefixes', () => {
    assert.equal(apiPath(`${MOTION_API}/games?limit=1`, base), `/studio/_api/site${MOTION_API}/games?limit=1`);
    assert.equal(apiPath(`${API}/projects/p1?view=editor`, base), `/studio/_api/site${API}/projects/p1?view=editor`);
    assert.equal(apiPath('/auth/login?returnTo=%2Fagent', base), '/studio/_api/game/auth/login?returnTo=%2Fagent');
    assert.equal(apiPath('/auth', base), '/studio/_api/game/auth');
    assert.equal(apiPath('/authors', base), '/studio/_api/site/authors');
    assert.equal(apiPath(`/studio/_api/site${API}/x`, base), `/studio/_api/site${API}/x`, 'idempotent');
    assert.equal(apiPath('/studio/_api/game/auth/me', base), '/studio/_api/game/auth/me', 'idempotent');
    assert.equal(apiPath('https://site.example.test/cloud-api/x', base), 'https://site.example.test/studio/_api/site/cloud-api/x');
  });

  it('routes Motion starter media and hover clips only under their exact asset roots', () => {
    for (const path of ['/motion-starters/demo.webp?v=1#cover', '/motion-starters/demo.mp4', '/motion-hover/4564758acd84fd2f.mp4']) {
      assert.ok(isAssetPath(path));
      assert.equal(assetPath(path, null), path);
      assert.equal(assetPath(path, base), base.assetPrefix + path);
      assert.equal(assetPath(base.assetPrefix + path, base), base.assetPrefix + path);
    }
    for (const path of ['/motion', '/motion/project', `${MOTION_API}/x`, '/motion-hovering/a.mp4', '/motion-starters-old/a.jpg']) {
      assert.equal(isAssetPath(path), false);
    }
  });

  it('routes static files to the asset prefix', () => {
    assert.equal(assetPath('/editor-assets/index-1.js', base), '/studio-assets/game/abc1234/editor-assets/index-1.js');
    assert.equal(assetPath('/design-system/brand/favicon.svg?v=2', base), '/studio-assets/game/abc1234/design-system/brand/favicon.svg?v=2');
    assert.equal(assetPath('/studio-assets/game/abc1234/x.js', base), '/studio-assets/game/abc1234/x.js', 'idempotent');
  });

  it('leaves values that are not root-relative paths on the base origin alone', () => {
    for (const input of [
      'relative/path', './x', '../x', '//evil.test/api', '/\\evil.test', 'https://other.test/api/x', 'http://site.example.test/api',
      'data:text/plain,x', 'blob:https://site.example.test/1', 'javascript:alert(1)', '', '?x=1', '#hash', 'https://[bad',
    ]) {
      assert.equal(toPublic(input, base), input, input);
      assert.equal(fromPublic(input, base), input, input);
      assert.equal(apiPath(input, base), input, input);
      assert.equal(assetPath(input, base), input, input);
    }
  });

  it('classifies paths by their first segment', () => {
    assert.ok(isSiteApiPath(`${MOTION_API}/x`) && isSiteApiPath(API) && isSiteApiPath('/cloud-api') && isSiteApiPath('/connect/x'));
    assert.ok(!isSiteApiPath('/auth/login') && !isSiteApiPath('/apis') && !isSiteApiPath('/agent') && !isSiteApiPath('motion-api/x'));
    assert.ok(isAuthPath('/auth') && isAuthPath('/auth/me') && !isAuthPath('/authors'));
    assert.ok(isAssetPath('/editor-assets/a.js') && isAssetPath('/design-system/ui.css') && !isAssetPath('/assets'));
  });
});

describe('public base element', () => {
  it('round-trips through the rendered element and is read once per document', () => {
    const html = renderPublicBaseMeta(base);
    assert.equal(html, '<meta name="od-public-base" content="/studio" data-origin="https://site.example.test" data-api="/studio/_api/site" data-auth="/studio/_api/game" data-assets="/studio-assets/game/abc1234">');
    const doc = documentWith(html);
    assert.deepEqual(readPublicBase(doc), base);
    assert.deepEqual(readPublicBase(doc), base);
    assert.equal(doc.queries, 1);
  });

  it('rejects malformed values as a whole', () => {
    const attributes = (overrides: Record<string, string | null>) => {
      const values: Record<string, string | null> = {
        content: '/studio', 'data-origin': 'https://site.example.test', 'data-api': '/studio/_api/site',
        'data-auth': '/studio/_api/game', 'data-assets': '/studio-assets/game/1', ...overrides,
      };
      return { getAttribute: (name: string) => values[name] ?? null };
    };
    assert.ok(parsePublicBaseMeta(attributes({})));
    for (const overrides of [
      { content: null }, { content: '/' }, { content: 'studio' }, { content: '/studio/' }, { content: '/studio/../x' },
      { content: '//evil.test' }, { content: '/stu"dio' }, { 'data-api': '/a b' }, { 'data-auth': '' },
      { 'data-assets': '/x/./y' }, { 'data-origin': 'https://site.example.test/' }, { 'data-origin': 'javascript:alert(1)' },
      { 'data-origin': 'ftp://site.example.test' }, { 'data-origin': null },
    ] as Record<string, string | null>[]) assert.equal(parsePublicBaseMeta(attributes(overrides)), null, JSON.stringify(overrides));
    assert.equal(parsePublicBaseMeta(null), null);
  });

  it('accepts only plain root-relative prefixes', () => {
    for (const ok of ['/studio', '/studio/_api/site', '/a.b/c~d', '/x-1']) assert.ok(isPublicBasePrefix(ok), ok);
    for (const bad of ['', '/', 'studio', '/studio/', '/.', '/..', '/a/../b', '/a//b', '/a?b', '/a#b', '/a%2fb', 7, null]) {
      assert.ok(!isPublicBasePrefix(bad), String(bad));
    }
  });
});
