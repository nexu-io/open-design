import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { designHttp } from '../design-projects.ts';
import { designCatalog } from '../shared/design-catalog.ts';
import { serveDesignCatalog } from '../shared/design-catalog-http.ts';
import { designRoutes } from '../shared/design-project.ts';
import { designSkillCoverSvg } from '../shared/design-skill-cover.ts';

test('designSkillCoverSvg generates valid deterministic 16:10 SVG for every catalog skill', () => {
  const skills = designCatalog().skills({});
  assert.ok(skills.length > 0, 'catalog should contain design skills');

  const rendered = new Set<string>();
  for (const skill of skills) {
    const svg = designSkillCoverSvg(skill);
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="250" viewBox="0 0 400 250">'), `${skill.id} header`);
    assert.ok(svg.endsWith('</svg>'), `${skill.id} closing tag`);
    assert.equal(svg, designSkillCoverSvg(skill), `${skill.id} should be deterministic`);
    assert.ok(!svg.includes('<script'), `${skill.id} must not embed scripts`);
    rendered.add(svg);
  }
  assert.ok(rendered.size > 20, `expected rich visual variety across catalog, got ${rendered.size} unique SVGs`);
});

test('designSkillCoverSvg prioritizes domain ID motifs over generic workflow description words', () => {
  const byId = new Map(designCatalog().skills({}).map(s => [s.id, s]));
  const dubbing = designSkillCoverSvg(byId.get('video-dubbing-lipsync')!);
  const lookbook = designSkillCoverSvg(byId.get('film-lookbook-style-bible')!);
  const turnaround = designSkillCoverSvg(byId.get('character-turnaround-sheet')!);
  // Diagram motif renders connector curves starting at M126 96; domain motifs must not fall back to it.
  assert.ok(!dubbing.includes('M126 96'), 'video-dubbing-lipsync should render audio motif, not diagram');
  assert.ok(!lookbook.includes('M126 96'), 'film-lookbook-style-bible should render document motif, not diagram');
  assert.ok(!turnaround.includes('M126 96'), 'character-turnaround-sheet should render gallery motif, not diagram');
});

test('designSkillCoverSvg escapes XML special characters in titles and categories', () => {
  const svg = designSkillCoverSvg({
    id: 'xss-probe',
    title: 'Luxury <script> & "Editorial"',
    description: 'Soft luxury & editorial typography',
    category: 'creative & <direction>',
    scenario: null,
  });
  assert.ok(!svg.includes('<script>'));
  assert.ok(svg.includes('&amp;'));
});

test('serveDesignCatalog serves deterministic SVG skill covers with sandbox headers for cloud and desktop routes', async () => {
  const firstSkill = designCatalog().skills({})[0];
  assert.ok(firstSkill, 'expected at least one catalog skill');
  assert.equal(
    designRoutes.catalogSkillCover(firstSkill.id),
    `/motion-api/design/catalog/skills/${encodeURIComponent(firstSkill.id)}/cover.svg`,
  );

  const sub = `catalog/skills/${encodeURIComponent(firstSkill.id)}/cover.svg`;
  const getRes = await serveDesignCatalog('GET', sub, new URLSearchParams());
  assert.ok(getRes);
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers['Content-Type'], 'image/svg+xml; charset=utf-8');
  assert.equal(getRes.headers['Cache-Control'], 'public, max-age=86400');
  assert.equal(getRes.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(getRes.headers['Content-Security-Policy'], "sandbox; default-src 'none'");
  assert.equal(getRes.body?.toString('utf8'), designSkillCoverSvg(firstSkill));

  const headRes = await serveDesignCatalog('HEAD', sub, new URLSearchParams());
  assert.ok(headRes);
  assert.equal(headRes.status, 200);
  assert.equal(headRes.body, undefined);

  const missing = await serveDesignCatalog('GET', 'catalog/skills/does-not-exist-999/cover.svg', new URLSearchParams());
  assert.equal(missing?.status, 404);

  const malformed = await serveDesignCatalog('GET', 'catalog/skills/%E0%A4%A/cover.svg', new URLSearchParams());
  assert.equal(malformed?.status, 404);
});

test('designHttp serves generated SVG covers and 404s unknown skills', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'om-skill-cover-'));
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const handled = await designHttp(req, res, url, dir, 'http://127.0.0.1', async () => ({}));
    if (!handled) {
      res.writeHead(404);
      res.end('not found');
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const base = `http://127.0.0.1:${port}`;

  try {
    const firstSkill = designCatalog().skills({})[0];
    assert.ok(firstSkill, 'expected at least one catalog skill');
    assert.equal(
      designRoutes.catalogSkillCover(firstSkill.id),
      `/motion-api/design/catalog/skills/${encodeURIComponent(firstSkill.id)}/cover.svg`,
    );

    const res = await fetch(`${base}/api/design/catalog/skills/${encodeURIComponent(firstSkill.id)}/cover.svg`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/svg+xml; charset=utf-8');
    assert.equal(res.headers.get('content-security-policy'), "sandbox; default-src 'none'");
    const body = await res.text();
    assert.equal(body, designSkillCoverSvg(firstSkill));

    const headRes = await fetch(`${base}/api/design/catalog/skills/${encodeURIComponent(firstSkill.id)}/cover.svg`, { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    assert.equal(await headRes.text(), '');

    const missing = await fetch(`${base}/api/design/catalog/skills/does-not-exist-999/cover.svg`);
    assert.equal(missing.status, 404);

    const malformed = await fetch(`${base}/api/design/catalog/skills/%E0%A4%A/cover.svg`);
    assert.equal(malformed.status, 404);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
