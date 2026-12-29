import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import http from 'node:http';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  DesignError,
  DesignProjects,
  allowDesignExportNoSandbox,
  designExportSandboxWarning,
  buildBlockedResourceWarning,
  designHttp,
  dispatchDesignTool,
  isAllowedVisualExportRequest,
  launchDesignHeadlessBrowser,
} from '../design-projects.ts';
import { readProjectZip } from '../shared/project-zip.ts';
import { browserExecutable } from '../browser.ts';

async function tempService() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'om-design-test-'));
  return { dir, service: new DesignProjects(dir), cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('design project lifecycle: create blank/template, revision conflict, idempotency, versions and restore', async () => {
  const { service, cleanup } = await tempService();
  try {
    const created = await service.create({ requestId: 'req-create-1', scenario: 'prototype', title: 'Landing Demo', designSystemId: 'stripe' }, 'http://127.0.0.1:4100');
    assert.equal(created.scenario, 'prototype');
    assert.equal(created.title, 'Landing Demo');
    assert.equal(created.designSystemId, 'stripe');
    assert.equal(created.versionLabel, 'v1');
    assert(created.files.some(f => f.path === 'index.html'));
    assert(created.files.some(f => f.path === 'DESIGN.md'));
    assert.equal(created.editorUrl, `http://127.0.0.1:4100/design/projects/${created.id}`);

    // Replay same requestId returns identical project without duplicating.
    const replayed = await service.create({ requestId: 'req-create-1', scenario: 'prototype', title: 'Landing Demo', designSystemId: 'stripe' }, 'http://127.0.0.1:4100');
    assert.equal(replayed.id, created.id);
    assert.equal((await service.list()).length, 1);

    // Stale revision fails with VERSION_CONFLICT.
    await assert.rejects(
      () => service.write(created.id, { requestId: 'req-bad', expectedRevision: '0'.repeat(64), files: [{ path: 'index.html', content: '<h1>nope</h1>' }] }),
      (error: unknown) => error instanceof DesignError && error.code === 'VERSION_CONFLICT',
    );

    // Path traversal rejected.
    await assert.rejects(
      () => service.write(created.id, { requestId: 'req-trav', expectedRevision: created.revision, files: [{ path: '../evil.html', content: 'x' }] }),
      (error: unknown) => error instanceof DesignError && error.code === 'INVALID_ARGUMENT',
    );

    // Valid write creates v2.
    const w1 = await service.write(created.id, {
      requestId: 'req-w1', expectedRevision: created.revision,
      files: [{ path: 'index.html', content: '<!doctype html><html><body><h1>Version Two</h1></body></html>' }],
      summary: 'Update hero title', source: 'agent',
    });
    assert.equal(w1.version.label, 'v2');
    assert.equal(w1.project.versionLabel, 'v2');

    // Second write creates v3.
    const w2 = await service.write(created.id, {
      requestId: 'req-w2', expectedRevision: w1.project.revision,
      files: [{ path: 'index.html', content: '<!doctype html><html><body><h1>Version Three</h1></body></html>' }],
      summary: 'Update again', source: 'manual',
    });
    assert.equal(w2.version.label, 'v3');

    const originalHistory = await service.listVersions(created.id);
    assert.deepEqual(originalHistory.versions.map(version => version.label), ['v3', 'v2', 'v1']);

    // Restoring v2 switches the active snapshot and leaves history intact.
    const restoreInput = { requestId: 'req-restore', expectedRevision: w2.project.revision };
    const restored = await service.restoreVersion(created.id, w1.version.id, restoreInput);
    assert.equal(restored.changed, true);
    assert.deepEqual(restored.version, w1.version);
    assert.equal(restored.project.versionId, w1.version.id);
    assert.equal(restored.project.versionLabel, 'v2');
    const readBack = await service.readFile(created.id, 'index.html');
    assert(readBack.content.includes('Version Two'));

    const unchanged = await service.restoreVersion(created.id, w1.version.id, { requestId: 'req-restore-again', expectedRevision: restored.project.revision });
    assert.equal(unchanged.changed, false);
    assert.deepEqual(unchanged.project, restored.project);
    assert.deepEqual(unchanged.version, restored.version);
    await assert.rejects(
      () => service.restoreVersion(created.id, w1.version.id, { requestId: 'req-stale-restore', expectedRevision: w2.project.revision }),
      (error: unknown) => error instanceof DesignError && error.code === 'VERSION_CONFLICT',
    );

    assert.deepEqual(await service.listVersions(created.id), { ...originalHistory, currentVersionId: w1.version.id });

    // A newer snapshot stays restorable. Replaying the old request returns its receipt without switching again.
    const forward = await service.restoreVersion(created.id, w2.version.id, { requestId: 'req-restore-forward', expectedRevision: restored.project.revision });
    assert.equal(forward.changed, true);
    assert.deepEqual(forward.version, w2.version);
    assert.equal(forward.project.versionId, w2.version.id);
    assert.deepEqual(await service.restoreVersion(created.id, w1.version.id, restoreInput), restored);
    assert.deepEqual(await service.listVersions(created.id), originalHistory);
    assert((await service.readFile(created.id, 'index.html')).content.includes('Version Three'));

    const editingBase = await service.restoreVersion(created.id, w1.version.id, { requestId: 'req-restore-for-edit', expectedRevision: forward.project.revision });
    const nextEdit = await service.write(created.id, {
      requestId: 'req-w3', expectedRevision: editingBase.project.revision,
      files: [{ path: 'index.html', content: '<!doctype html><html><body><h1>New edit from Version Two</h1></body></html>' }],
    });
    assert.equal(nextEdit.version.label, 'v4');
    assert.deepEqual(await service.listVersions(created.id), {
      ...originalHistory, currentVersionId: nextEdit.version.id, versions: [nextEdit.version, ...originalHistory.versions],
    });
    const rawV3 = await service.readRawFile(created.id, 'index.html', w2.version.id);
    assert(rawV3.body.toString('utf8').includes('Version Three'));

    // Template creation works.
    const fromTpl = await service.create({ requestId: 'req-tpl', templateId: 'dashboard' });
    assert.equal(fromTpl.source, 'template');
    assert.equal(fromTpl.templateId, 'dashboard');
    assert(fromTpl.files.some(f => f.path === fromTpl.entry));

    // Rename, duplicate, trash, restore, delete.
    const renamed = await service.rename(created.id, { title: 'Renamed Demo', expectedTitle: 'Landing Demo', requestId: 'req-ren' });
    assert.equal(renamed.title, 'Renamed Demo');
    const dup = await service.duplicate(created.id, { requestId: 'req-dup' });
    assert.notEqual(dup.id, created.id);
    await assert.rejects(() => service.remove(dup.id, 'req-del-early'), (e: unknown) => e instanceof DesignError && e.code === 'INVALID_ARGUMENT');
    await service.trash(dup.id, 'req-trash');
    assert.equal((await service.list({ trashed: true })).length, 1);
    const removed = await service.remove(dup.id, 'req-del-ok');
    assert.equal(removed.deletedId, dup.id);
  } finally { await cleanup(); }
});

test('files an Agent changed in place become one Agent version, and unchanged files add none (OPEND-6489)', async () => {
  const { service, cleanup } = await tempService();
  try {
    const created = await service.create({ requestId: 'req-agent', title: 'Deck' });
    assert.equal((await service.recordAgentChange(created.id)).version, null, 'nothing changed since creation');

    await writeFile(path.join(service.projectDir(created.id), created.entry), '<!doctype html><html><body><h1>Agent edit</h1></body></html>');
    const recorded = await service.recordAgentChange(created.id);
    assert.equal(recorded.version?.source, 'agent');
    assert.equal(recorded.project.revision, (await service.get(created.id)).revision);
    assert.equal((await service.listVersions(created.id)).currentVersionId, recorded.version?.id);

    assert.equal((await service.recordAgentChange(created.id)).version, null, 'the same files are not recorded twice');
    assert.equal(await service.shelfProject(created.id), undefined, 'a project kept on disk has no Shelf project');
    await assert.rejects(service.recordAgentChange('00000000-0000-4000-8000-0000000000ff'), (e: unknown) => e instanceof DesignError && e.code === 'NOT_FOUND');
  } finally {
    await cleanup();
  }
});

test('version restore switches between distinct snapshots with identical files and entry', async () => {
  const { service, cleanup } = await tempService();
  try {
    const project = await service.create({ requestId: 'identical-create', scenario: 'prototype' });
    const { content } = await service.readFile(project.id, project.entry);
    const written = await service.write(project.id, {
      requestId: 'identical-write', expectedRevision: project.revision,
      files: [{ path: project.entry, content }],
    });
    assert.equal(written.project.revision, project.revision);
    assert.equal(written.project.entry, project.entry);
    assert.notEqual(written.version.id, project.versionId);
    const history = await service.listVersions(project.id);
    const active = await service.restoreVersion(project.id, project.versionId!, {
      requestId: 'identical-restore', expectedRevision: written.project.revision,
    });
    assert.equal(active.changed, true);
    assert.equal(active.version.id, project.versionId);
    assert.equal(active.project.versionId, project.versionId);
    assert.equal(active.project.revision, written.project.revision);
    assert.deepEqual(await service.listVersions(project.id), { ...history, currentVersionId: project.versionId });
  } finally { await cleanup(); }
});

test('design comments support element/region/pen annotations and optimistic commentRevision', async t => {
  const { service, cleanup } = await tempService();
  try {
    const project = await service.create({ requestId: 'c-create', scenario: 'deck', title: 'Pitch Deck' });
    const created = await service.createComment(project.id, {
      requestId: 'c-1', expectedRevision: project.revision, text: 'Tighten headline spacing',
      anchor: {
        filePath: 'index.html',
        viewport: { id: 'desktop', width: 1440, height: 900 },
        slideIndex: 0,
        element: { selector: '.slide.active h1', tagName: 'h1', label: 'Headline', text: 'Pitch Deck', box: { x: 80, y: 120, width: 520, height: 72 } },
        annotation: { version: 1, coordinateSpace: 'normalized', width: 1440, height: 900, marks: [{ kind: 'rectangle', points: [{ x: 0.1, y: 0.1 }, { x: 0.4, y: 0.25 }] }] },
      },
    });
    assert.equal(created.comment.status, 'open');
    assert.equal(created.comment.commentRevision, 1);
    await assert.rejects(() => service.createComment(project.id, {
      requestId: 'invalid-scroll', expectedRevision: project.revision, text: 'Invalid scroll point',
      anchor: { ...created.comment.anchor, scroll: { x: 0, y: Infinity } },
    }), { code: 'INVALID_ARGUMENT' });
    await assert.rejects(() => service.createComment(project.id, {
      requestId: 'invalid-scroll-container', expectedRevision: project.revision, text: 'Invalid scroll container',
      anchor: { ...created.comment.anchor, scroll: { x: 0, y: 0, containers: [{ selector: 'main', x: NaN, y: 0 }] } },
    }), { code: 'INVALID_ARGUMENT' });

    // Resolve with right revision succeeds.
    const resolved = await service.updateComment(project.id, created.comment.id, { status: 'resolved', expectedCommentRevision: 1 });
    assert.equal(resolved.comment.status, 'resolved');
    assert.equal(resolved.comment.commentRevision, 2);

    // Stale commentRevision fails with COMMENT_CONFLICT.
    await assert.rejects(
      () => service.updateComment(project.id, created.comment.id, { status: 'open', expectedCommentRevision: 1 }),
      (error: unknown) => error instanceof DesignError && error.code === 'COMMENT_CONFLICT',
    );

    // A second server can win the write after the initial revision check.
    t.mock.method(service['records'], 'setComments', async () => {
      throw Object.assign(new Error('Concurrent edit'), { code: 'COMMENT_CONFLICT', status: 409 });
    });
    await assert.rejects(
      () => service.updateComment(project.id, created.comment.id, { text: 'Stale', expectedCommentRevision: 2 }),
      (error: unknown) => error instanceof DesignError && error.code === 'COMMENT_CONFLICT' && error.status === 409,
    );
  } finally { await cleanup(); }
});

test('saved region preview captures the full annotated viewport and keeps the render isolated', { timeout: 30_000 }, async t => {
  if (!await browserExecutable().catch(() => null)) {
    t.skip('Chrome or Chromium is unavailable');
    return;
  }
  const { dir, service, cleanup } = await tempService();
  let outsideRequests = 0;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/outside-snapshot') outsideRequests++;
    const handled = await designHttp(req, res, url, dir, 'http://127.0.0.1', async () => ({}));
    if (!handled) { res.writeHead(404); res.end(); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  const origin = `http://127.0.0.1:${port}`;
  try {
    const project = await service.create({ requestId: 'region-preview-create', scenario: 'mobile-app' });
    const old = await service.write(project.id, {
      requestId: 'region-preview-v2', expectedRevision: project.revision,
      files: [
        { path: 'index.html', content: `<!doctype html><link rel="stylesheet" href="colors.css"><img src="${origin}/outside-snapshot" alt="">` },
        { path: 'colors.css', content: 'html { background: #154abc; }' },
      ],
    });
    const anchor = {
      filePath: 'index.html', viewport: { id: 'mobile' as const, width: 390, height: 844 },
      region: { x: 23, y: 30, width: 94, height: 34 },
    };
    const first = await service.createComment(project.id, {
      requestId: 'region-preview-first', expectedRevision: old.project.revision, text: 'Old region', anchor,
    });
    const current = await service.write(project.id, {
      requestId: 'region-preview-v3', expectedRevision: old.project.revision,
      files: [{ path: 'colors.css', content: 'html { background: #b31267; }' }],
    });
    const second = await service.createComment(project.id, {
      requestId: 'region-preview-second', expectedRevision: current.project.revision, text: 'Current region', anchor,
    });
    const prefix = `${origin}/api/design/projects/${project.id}/comments`;
    const [historical, latest] = await Promise.all([
      fetch(`${prefix}/${first.comment.id}/preview`),
      fetch(`${prefix}/${second.comment.id}/preview`),
    ]);
    assert.equal(historical.status, 200);
    assert.equal(latest.status, 200);
    assert.equal(historical.headers.get('content-type'), 'image/png');
    assert.equal(historical.headers.get('cross-origin-resource-policy'), 'same-origin');
    const png = Buffer.from(await historical.arrayBuffer());
    assert.equal(png.readUInt32BE(16), anchor.viewport.width);
    assert.equal(png.readUInt32BE(20), anchor.viewport.height);
    assert.notDeepEqual(png, Buffer.from(await latest.arrayBuffer()), 'Styles come from each comment’s source revision');
    const wide = await service.createComment(project.id, {
      requestId: 'region-preview-wide', expectedRevision: current.project.revision, text: 'Wide region',
      anchor: { ...anchor, viewport: { id: 'desktop', width: 1600, height: 900 } },
    });
    const wideResponse = await fetch(`${prefix}/${wide.comment.id}/preview`);
    assert.equal(wideResponse.status, 200);
    const widePng = Buffer.from(await wideResponse.arrayBuffer());
    assert.equal(widePng.readUInt32BE(16), 960);
    assert.equal(widePng.readUInt32BE(20), 540);
    assert.equal(outsideRequests, 0);
    assert.equal((await fetch(`${prefix}/missing/preview`)).status, 404);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await cleanup();
  }
});

test('saved region and pen previews replay window and nested scrolling from the annotated viewport', { timeout: 30_000 }, async t => {
  if (!await browserExecutable().catch(() => null)) {
    t.skip('Chrome or Chromium is unavailable');
    return;
  }
  const { service, cleanup } = await tempService();
  try {
    const viewport = { id: 'mobile' as const, width: 390, height: 280 };
    const project = await service.create({ requestId: 'scrolled-preview-create', scenario: 'mobile-app' });
    const styles = `<style>
      html, body { margin: 0; scroll-behavior: smooth; }
      ::-webkit-scrollbar { display: none; }
      .grid { display: grid; grid-template-columns: repeat(2, 390px); }
      .tile { width: 390px; height: 280px; background: #1a44aa; }
      .content { overflow: auto; scroll-behavior: smooth; }
      .not-selected { background: #c92727; }
      .selected { background: #0a8a67; }
      .toolbar { position: fixed; inset: 0 0 auto; height: 24px; background: #133635; }
    </style>`;
    const tile = '<div class="tile"></div>';
    const selected = '<div class="tile selected"></div>';
    const doc = (body: string) => `<!doctype html>${styles}<div class="toolbar"></div>${body}`;
    const current = await service.write(project.id, {
      requestId: 'scrolled-preview-write', expectedRevision: project.revision,
      files: [
        { path: 'index.html', content: doc(`<div class="grid">${tile}${tile}${tile}<main class="tile content"><div class="tile not-selected"></div>${selected}</main></div>`) },
        { path: 'expected.html', content: doc(selected) },
      ],
    });
    const anchor = { filePath: 'index.html', viewport, region: { x: 15, y: 35, width: 100, height: 40 } };
    const scroll = { x: 390, y: 280, containers: [{ selector: '.content', x: 0, y: 280 }] };
    const atTarget = await service.createComment(project.id, {
      requestId: 'scrolled-preview-target', expectedRevision: current.project.revision, text: 'Scrolled region', anchor: { ...anchor, scroll },
    });
    const atTop = await service.createComment(project.id, {
      requestId: 'scrolled-preview-top', expectedRevision: current.project.revision, text: 'Old region with no scroll data', anchor,
    });
    const reference = await service.createComment(project.id, {
      requestId: 'scrolled-preview-reference', expectedRevision: current.project.revision, text: 'Expected capture', anchor: { ...anchor, filePath: 'expected.html' },
    });
    const pen = await service.createComment(project.id, {
      requestId: 'scrolled-preview-pen', expectedRevision: current.project.revision, text: 'Straight pen stroke',
      anchor: {
        filePath: 'index.html', viewport: { ...viewport, height: 320 }, scroll,
        annotation: {
          version: 1, coordinateSpace: 'normalized', width: viewport.width, height: viewport.height,
          marks: [{ kind: 'pen', points: [{ x: 0.25, y: 0.4 }, { x: 0.75, y: 0.4 }] }],
        },
      },
    });

    assert.deepEqual(atTarget.comment.anchor.scroll, scroll);
    const image = await service.renderCommentPreview(project.id, atTarget.comment.id);
    assert.equal(image.readUInt32BE(16), viewport.width);
    assert.equal(image.readUInt32BE(20), viewport.height);
    assert.deepEqual(image, await service.renderCommentPreview(project.id, reference.comment.id), 'The capture shows the viewport after both scrolls');
    assert.deepEqual(await service.renderCommentPreview(project.id, pen.comment.id), image, 'The pen background uses the actual drawing dimensions and scroll position');
    assert.notDeepEqual(image, await service.renderCommentPreview(project.id, atTop.comment.id), 'Existing comments without scroll data still use the top viewport');
  } finally { await cleanup(); }
});

test('saved static deck previews report the captured slide for isolated and legacy scrolling views', { timeout: 30_000 }, async t => {
  if (!await browserExecutable().catch(() => null)) {
    t.skip('Chrome or Chromium is unavailable');
    return;
  }
  const { dir, service, cleanup } = await tempService();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (!await designHttp(req, res, url, dir, 'http://127.0.0.1', async () => ({}))) {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  try {
    const project = await service.create({ requestId: 'static-preview-create', scenario: 'deck' });
    const viewport = { id: 'desktop' as const, width: 320, height: 180 };
    const styles = `<style>
      body { margin: 0; }
      ::-webkit-scrollbar { display: none; }
      section.slide { height: 180px; }
      section.cover { background: #2045e3; }
      section.middle { background: #e11342; }
      section.target { background: #14ad65; }
    </style>`;
    const cover = '<section class="slide cover"><div class="slide"></div></section>';
    const middle = '<section class="slide middle"></section>';
    const target = '<section class="slide target"></section>';
    const current = await service.write(project.id, {
      requestId: 'static-preview-write', expectedRevision: project.revision,
      files: [
        { path: 'index.html', content: `<!doctype html>${styles}${cover}${middle}${target}` },
        { path: 'target.html', content: `<!doctype html>${styles}${target}` },
      ],
    });
    const anchor = { filePath: 'index.html', viewport, region: { x: 15, y: 35, width: 100, height: 40 } };
    const input = { expectedRevision: current.project.revision, text: 'Mark on the target slide' };
    await assert.rejects(service.createComment(project.id, {
      ...input, requestId: 'static-preview-without-slide-index', anchor: { ...anchor, isolatedSlide: true },
    }), (error: unknown) => error instanceof DesignError && error.code === 'INVALID_ARGUMENT');
    const isolated = await service.createComment(project.id, {
      ...input, requestId: 'static-preview-isolated', anchor: { ...anchor, slideIndex: 2, isolatedSlide: true },
    });
    const legacy = await service.createComment(project.id, {
      ...input, requestId: 'static-preview-legacy', anchor: { ...anchor, slideIndex: 0, scroll: { x: 0, y: 360 } },
    });
    const reference = await service.createComment(project.id, {
      ...input, requestId: 'static-preview-reference', anchor: { ...anchor, filePath: 'target.html' },
    });
    const prefix = `http://127.0.0.1:${port}/api/design/projects/${project.id}/comments`;
    const [referencePreview, isolatedPreview, legacyPreview] = await Promise.all(
      [reference, isolated, legacy].map(({ comment }) => fetch(`${prefix}/${comment.id}/preview`)),
    );
    assert.equal(referencePreview.status, 200);
    assert.equal(isolatedPreview.status, 200);
    assert.equal(legacyPreview.status, 200);
    assert.equal(referencePreview.headers.get('x-openmotion-slide-index'), null);
    assert.equal(isolatedPreview.headers.get('x-openmotion-slide-index'), '2');
    assert.equal(legacy.comment.anchor.slideIndex, 0);
    assert.equal(legacyPreview.headers.get('x-openmotion-slide-index'), '2');
    const expected = Buffer.from(await referencePreview.arrayBuffer());
    assert.deepEqual(Buffer.from(await isolatedPreview.arrayBuffer()), expected, 'Isolated snapshots show the recorded top-level slide');
    assert.deepEqual(Buffer.from(await legacyPreview.arrayBuffer()), expected, 'Legacy snapshots keep the original document scroll position');
    const legacyMetadata = await fetch(`${prefix}/${legacy.comment.id}/preview?view=viewport`, { method: 'HEAD' });
    assert.equal(legacyMetadata.status, 200);
    assert.equal(legacyMetadata.headers.get('x-openmotion-slide-index'), '2');
    assert.equal(legacyMetadata.headers.get('content-length'), String(expected.length));
    assert.equal((await legacyMetadata.arrayBuffer()).byteLength, 0);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await cleanup();
  }
});

test('saved element preview renders the annotated deck page from the original revision', { timeout: 30_000 }, async t => {
  if (!await browserExecutable().catch(() => null)) {
    t.skip('Chrome or Chromium is unavailable');
    return;
  }
  const { service, cleanup } = await tempService();
  try {
    const project = await service.create({ requestId: 'element-preview-create', scenario: 'deck' });
    const styles = `
      html, body, .slide { width: 100%; height: 100%; margin: 0; }
      .slide { display: none; }
      .slide[data-visible] { display: flow-root; }
      .first { background: #1435ba; }
      .fourth { background: #fcdf31; }
      h2 { margin: 72px 33px 0; }
    `;
    const first = '<section class="slide first" data-visible><h2>First slide</h2></section>';
    const targetHtml = '<h2>Galilean moons</h2>';
    const fourth = `<section class="slide fourth">${targetHtml}</section>`;
    const doc = (body: string) => `<!doctype html><link rel="stylesheet" href="colors.css">${body}`;
    const deckHtml = doc(`${first}<section class="slide"></section><section class="slide"></section>${fourth}
      <script>
        window.addEventListener('message', ({ source, data }) => {
          if (source !== window.parent || data?.type !== 'od:slide' || data.action !== 'go') return;
          document.querySelectorAll('.slide').forEach((slide, i) => slide.toggleAttribute('data-visible', i === data.index));
        });
      </script>`);
    const old = await service.write(project.id, {
      requestId: 'element-preview-v2', expectedRevision: project.revision,
      files: [
        { path: 'index.html', content: deckHtml },
        { path: 'fourth.html', content: doc(fourth.replace('class="slide fourth"', 'class="slide fourth" data-visible')) },
        { path: 'colors.css', content: styles },
      ],
    });
    const viewport = { id: 'desktop' as const, width: 574, height: 309 };
    const anchor = {
      filePath: 'index.html', viewport, slideIndex: 3,
      element: { selector: '.fourth h2', tagName: 'h2', label: 'Galilean moons', text: 'Galilean moons', htmlHint: targetHtml, box: { x: 33, y: 72, width: 508, height: 24 } },
    };
    const original = await service.createComment(project.id, {
      requestId: 'element-preview-original', expectedRevision: old.project.revision, text: 'Change the heading font', anchor,
    });
    const reference = await service.createComment(project.id, {
      requestId: 'element-preview-reference', expectedRevision: old.project.revision, text: 'Known fourth slide',
      anchor: { ...anchor, filePath: 'fourth.html', slideIndex: undefined },
    });
    const corporate = await service.write(project.id, {
      requestId: 'element-preview-corporate', expectedRevision: old.project.revision,
      files: [{ path: 'index.html', content: deckHtml.replace(targetHtml, '<h2>Corporate promises</h2>') }],
    });
    const stale = await service.createComment(project.id, {
      requestId: 'element-preview-legacy', expectedRevision: corporate.project.revision, text: 'Captured before the frame reloaded', anchor,
    });
    const restored = await service.restoreVersion(project.id, old.version.id, {
      requestId: 'element-preview-resume', expectedRevision: corporate.project.revision,
    });
    const current = await service.write(project.id, {
      requestId: 'element-preview-recolor', expectedRevision: restored.project.revision,
      files: [{ path: 'colors.css', content: styles.replace('#fcdf31', '#ba1467') }],
    });
    const latest = await service.createComment(project.id, {
      requestId: 'element-preview-latest', expectedRevision: current.project.revision, text: 'Already recolored', anchor,
    });

    const image = await service.renderCommentPreview(project.id, original.comment.id);
    assert.equal((await service.renderCommentPreviewDetails(project.id, original.comment.id)).slideIndex, 3);
    assert.equal(image.readUInt32BE(16), viewport.width);
    assert.equal(image.readUInt32BE(20), viewport.height);
    assert.deepEqual(image, await service.renderCommentPreview(project.id, reference.comment.id), 'The recorded fourth slide is shown');
    assert.notDeepEqual(image, await service.renderCommentPreview(project.id, latest.comment.id), 'A later stylesheet edit cannot alter the original thumbnail');
    assert.deepEqual(image, await service.renderCommentPreview(project.id, stale.comment.id), 'The unique older matching slide repairs a stale frame thumbnail');
    assert.equal((await service.listComments(project.id)).comments.find(item => item.id === stale.comment.id)?.sourceRevision, corporate.project.revision);

    const corporateAgain = await service.restoreVersion(project.id, corporate.version.id, {
      requestId: 'element-preview-corporate-again', expectedRevision: current.project.revision,
    });
    const ambiguous = await service.createComment(project.id, {
      requestId: 'element-preview-ambiguous', expectedRevision: corporateAgain.project.revision, text: 'Could match either previous copy', anchor,
    });
    await assert.rejects(
      () => service.renderCommentPreview(project.id, ambiguous.comment.id),
      (error: unknown) => error instanceof DesignError && error.code === 'NOT_FOUND',
    );
  } finally { await cleanup(); }
});

test('export zip, open-design round-trip zip, standalone html, and import round-trip', async () => {
  const { dir, service, cleanup } = await tempService();
  try {
    const deck = await service.create({ requestId: 'exp-1', scenario: 'deck', title: 'Q4 Review', designSystemId: 'github' });
    // Add an extra CSS file and reference it from index.html so standalone HTML inlines it.
    const w = await service.write(deck.id, {
      requestId: 'exp-w', expectedRevision: deck.revision,
      files: [
        { path: 'extra.css', content: '.accent { color: #ff5500; }' },
        { path: 'index.html', content: (await service.readFile(deck.id, 'index.html')).content.replace('</head>', '<link rel="stylesheet" href="./extra.css" /></head>') },
      ],
    });

    // Standalone HTML inlines extra.css.
    const htmlExport = await service.exportProject(deck.id, { format: 'html' });
    const htmlStr = htmlExport.data.toString('utf8');
    assert(htmlStr.includes('.accent { color: #ff5500; }'), 'standalone html should inline local stylesheet');

    // Open Design ZIP includes manifest, handoff and .open-design/project.json.
    const odExport = await service.exportProject(deck.id, { format: 'open-design' });
    const entries = readProjectZip(odExport.data);
    assert(entries.has('DESIGN-MANIFEST.json'));
    assert(entries.has('DESIGN-HANDOFF.md'));
    assert(entries.has('.open-design/project.json'));
    const manifest = JSON.parse(entries.get('DESIGN-MANIFEST.json')!.toString('utf8'));
    assert.equal(manifest.schema, 'open-design.design-manifest.v1');
    assert.equal(manifest.title, 'Q4 Review');

    // Round-trip import from the exported Open Design ZIP preserves title, scenario and designSystemId.
    const zipFile = path.join(dir, 'roundtrip.zip');
    await writeFile(zipFile, odExport.data);
    const imported = await service.importPath(zipFile);
    assert.equal(imported.length, 1);
    assert.equal(imported[0].title, 'Q4 Review');
    assert.equal(imported[0].scenario, 'deck');
    assert.equal(imported[0].designSystemId, 'github');
    assert.notEqual(imported[0].id, w.project.id);

    // Optional visual export check when Chrome is present on this machine.
    const chrome = await browserExecutable().catch(() => undefined);
    if (chrome) {
      const pdf = await service.exportProject(deck.id, { format: 'pdf' });
      assert(pdf.data.subarray(0, 4).toString('utf8') === '%PDF');
      const pptx = await service.exportProject(deck.id, { format: 'pptx' });
      assert(pptx.data.subarray(0, 2).toString('utf8') === 'PK', 'pptx should be a valid zip container');
    }
  } finally { await cleanup(); }
});

test('version restore restores project entry invariant and write rejects deleting sole entry', async () => {
  const { service, cleanup } = await tempService();
  try {
    const created = await service.create({ requestId: 'req-entry-1', scenario: 'prototype', title: 'Entry Invariant' });
    const v1 = created.versionId!;
    assert.equal(created.entry, 'index.html');

    // Reject deleting the sole HTML entry without leaving another HTML file.
    await assert.rejects(
      () => service.write(created.id, { requestId: 'req-del-sole', expectedRevision: created.revision, deletes: ['index.html'] }),
      (error: unknown) => error instanceof DesignError && error.code === 'INVALID_ARGUMENT',
    );
    const stillIntact = await service.get(created.id);
    assert(stillIntact.files.some(f => f.path === 'index.html'));

    // Reject overlapping path in both files and deletes before mutating disk.
    await assert.rejects(
      () => service.write(created.id, {
        requestId: 'req-overlap-entry',
        expectedRevision: created.revision,
        files: [{ path: 'index.html', content: '<!doctype html><html><body><h1>Replaced</h1></body></html>' }],
        deletes: ['index.html'],
      }),
      (error: unknown) => error instanceof DesignError && error.code === 'INVALID_ARGUMENT',
    );
    const afterOverlap = await service.get(created.id);
    assert.equal(afterOverlap.revision, created.revision);
    assert(afterOverlap.files.some(f => f.path === 'index.html'));

    // Replace-style write: add page2.html, delete index.html, and switch entry to page2.html (v2).
    const w2 = await service.write(created.id, {
      requestId: 'req-entry-2',
      expectedRevision: created.revision,
      files: [{ path: 'page2.html', content: '<!doctype html><html><body><h1>Page Two</h1></body></html>' }],
      deletes: ['index.html'],
      entry: 'page2.html',
      summary: 'Replace index.html with page2.html',
    });
    assert.equal(w2.project.entry, 'page2.html');
    assert(!w2.project.files.some(f => f.path === 'index.html'));

    // Exporting historical v1 still succeeds even while current entry is page2.html.
    const v1Html = await service.exportProject(created.id, { format: 'html', versionId: v1 });
    assert(/<!doctype html>/i.test(v1Html.data.toString('utf8')));

    // Restoring v1 removes page2.html and restores stored.entry back to index.html.
    const restored = await service.restoreVersion(created.id, v1, { requestId: 'req-entry-restore', expectedRevision: w2.project.revision });
    assert.equal(restored.project.entry, 'index.html');
    assert.equal(restored.project.versionId, v1);
    assert(restored.project.previewUrl.endsWith('/index.html'));
    const restoredHtml = await service.exportProject(created.id, { format: 'html' });
    assert(/<!doctype html>/i.test(restoredHtml.data.toString('utf8')));

    // File bytes can match even if the current and target entry files differ.
    const alternatePage = { path: 'page2.html', content: '<!doctype html><html><body><h1>Page Two</h1></body></html>' };
    const withAlternate = await service.write(created.id, {
      requestId: 'req-add-alternate', expectedRevision: restored.project.revision, files: [alternatePage],
    });
    const switchedEntry = await service.write(created.id, {
      requestId: 'req-switch-entry', expectedRevision: withAlternate.project.revision, files: [alternatePage], entry: alternatePage.path,
    });
    assert.equal(switchedEntry.project.revision, withAlternate.project.revision);
    const restoredEntry = await service.restoreVersion(created.id, withAlternate.version.id, {
      requestId: 'req-restore-entry-only', expectedRevision: switchedEntry.project.revision,
    });
    assert.equal(restoredEntry.changed, true);
    assert.equal(restoredEntry.project.entry, 'index.html');
    assert.deepEqual(restoredEntry.version, withAlternate.version);
    assert.equal(restoredEntry.project.versionId, withAlternate.version.id);
    assert.deepEqual((await service.listVersions(created.id)).versions.map(version => version.label), ['v4', 'v3', 'v2', 'v1']);
  } finally { await cleanup(); }
});

test('raw HTML previews are served with CSP sandbox header while sub-resources remain un-sandboxed', async () => {
  const { dir, service, cleanup } = await tempService();
  const created = await service.create({ requestId: 'req-csp-1', scenario: 'prototype', title: 'CSP Isolation' });
  await service.write(created.id, {
    requestId: 'req-csp-2',
    expectedRevision: created.revision,
    files: [{ path: 'styles.css', content: 'body { color: #111; }' }],
  });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const handled = await designHttp(req, res, url, dir, 'http://127.0.0.1', async () => ({}));
    if (!handled) { res.writeHead(404); res.end(); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  try {
    const htmlRes = await fetch(`http://127.0.0.1:${port}/api/design/raw/${created.id}/index.html`);
    assert.equal(htmlRes.status, 200);
    const csp = htmlRes.headers.get('content-security-policy') ?? '';
    assert(csp.includes('sandbox'), `Expected CSP sandbox on raw HTML, got: ${csp}`);
    assert(!csp.includes('allow-same-origin'), 'Raw HTML must not grant allow-same-origin');

    const cssRes = await fetch(`http://127.0.0.1:${port}/api/design/raw/${created.id}/styles.css`);
    assert.equal(cssRes.status, 200);
    assert.equal(cssRes.headers.get('content-security-policy'), null);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await cleanup();
  }
});

test('catalog template thumb preview injects WebGL disposal and setInterval throttling guards', async () => {
  const { dir, cleanup } = await tempService();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const handled = await designHttp(req, res, url, dir, 'http://127.0.0.1', async () => ({}));
    if (!handled) { res.writeHead(404); res.end(); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  try {
    const listRes = await fetch(`http://127.0.0.1:${port}/api/design/catalog/templates?limit=1`);
    assert.equal(listRes.status, 200);
    const { items } = await listRes.json() as { items: Array<{ id: string; entry: string }> };
    assert(items.length > 0, 'Expected at least one built-in design template');
    const tpl = items[0];
    const thumbRes = await fetch(`http://127.0.0.1:${port}/api/design/catalog/templates/${encodeURIComponent(tpl.id)}/preview/${tpl.entry}?thumb=1`);
    assert.equal(thumbRes.status, 200);
    const html = await thumbRes.text();
    assert(html.includes('om:thumb-dispose'), 'Expected om:thumb-dispose handler in thumb perf guard');
    assert(html.includes('WEBGL_lose_context'), 'Expected WEBGL_lose_context cleanup in thumb perf guard');
    assert(html.includes('window.setInterval='), 'Expected setInterval throttling wrapper in thumb perf guard');
    assert.equal(thumbRes.headers.get('access-control-allow-origin'), '*');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await cleanup();
  }
});

test('sandboxed design raw and template preview routes expose CORS headers for sibling data fetches', async () => {
  const { dir, service, cleanup } = await tempService();
  const created = await service.create({ requestId: 'req-cors-1', scenario: 'live-artifact', title: 'Live Metrics' });
  await service.write(created.id, {
    requestId: 'req-cors-2',
    expectedRevision: created.revision,
    files: [{ path: 'data.json', content: JSON.stringify({ revenue: '$4.82M' }) }],
  });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const handled = await designHttp(req, res, url, dir, 'http://127.0.0.1', async () => ({}));
    if (!handled) { res.writeHead(404); res.end(); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  try {
    const preflightRes = await fetch(`http://127.0.0.1:${port}/api/design/raw/${created.id}/data.json`, { method: 'OPTIONS' });
    assert.equal(preflightRes.status, 204);
    assert.equal(preflightRes.headers.get('access-control-allow-origin'), '*');
    assert.match(preflightRes.headers.get('access-control-allow-methods') ?? '', /GET/);

    const dataRes = await fetch(`http://127.0.0.1:${port}/api/design/raw/${created.id}/data.json`);
    assert.equal(dataRes.status, 200);
    assert.equal(dataRes.headers.get('access-control-allow-origin'), '*');
    assert.deepEqual(await dataRes.json(), { revenue: '$4.82M' });

    const htmlRes = await fetch(`http://127.0.0.1:${port}/api/design/raw/${created.id}/index.html`);
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get('access-control-allow-origin'), '*');
    assert.match(htmlRes.headers.get('content-security-policy') ?? '', /^sandbox /);

    const listRes = await fetch(`http://127.0.0.1:${port}/api/design/catalog/templates?limit=1`);
    const { items } = await listRes.json() as { items: Array<{ id: string; entry: string }> };
    const tpl = items[0];
    const tplPreflight = await fetch(`http://127.0.0.1:${port}/api/design/catalog/templates/${encodeURIComponent(tpl.id)}/preview/${tpl.entry}`, { method: 'OPTIONS' });
    assert.equal(tplPreflight.status, 204);
    assert.equal(tplPreflight.headers.get('access-control-allow-origin'), '*');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await cleanup();
  }
});

const execFileAsync = promisify(execFile);

test('importPath rejects corrupt ZIP without triggering unhandledRejection under strict mode', async () => {
  const { dir, cleanup } = await tempService();
  try {
    const corruptZip = path.join(dir, 'corrupt.zip');
    await writeFile(corruptZip, Buffer.from('not-a-valid-zip-file'));
    const moduleUrl = pathToFileURL(path.resolve('design-projects.ts')).href;
    const script = `
      import assert from 'node:assert/strict';
      import http from 'node:http';
      import { DesignError, DesignProjects, designHttp } from ${JSON.stringify(moduleUrl)};

      const dataDir = ${JSON.stringify(dir)};
      const corruptZip = ${JSON.stringify(corruptZip)};
      const service = new DesignProjects(dataDir);

      // 1. Direct importPath call must reject cleanly without an unhandled rejection.
      await assert.rejects(
        () => service.importPath(corruptZip),
        err => err instanceof DesignError && err.code === 'INVALID_ARGUMENT',
      );

      // 2. HTTP JSON sourcePath import route must return 400 without crashing the server.
      const server = http.createServer(async (req, res) => {
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        const handled = await designHttp(req, res, url, dataDir, 'http://127.0.0.1', async () => ({ sourcePath: corruptZip }));
        if (!handled) { res.writeHead(404); res.end(); }
      });
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();
      try {
        const res = await fetch(\`http://127.0.0.1:\${port}/api/design/import\`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sourcePath: corruptZip }),
        });
        assert.equal(res.status, 400);
        const body = await res.json();
        assert.equal(body.error?.code, 'INVALID_ARGUMENT');
      } finally {
        await new Promise(resolve => server.close(resolve));
      }

      // Let an extra timer turn pass so strict mode would crash if any dangling rejection existed.
      await new Promise(resolve => setTimeout(resolve, 25));
      process.stdout.write('STRICT_OK');
    `;
    const { stdout } = await execFileAsync(
      process.execPath,
      ['--experimental-strip-types', '--unhandled-rejections=strict', '--input-type=module', '-e', script],
      { timeout: 15_000 },
    );
    assert.equal(stdout, 'STRICT_OK');
  } finally {
    await cleanup();
  }
});

test('visual export rejects non-HTML and missing filePath entries before rendering', async () => {
  const { service, cleanup } = await tempService();
  try {
    const project = await service.create({ requestId: 'exp-entry-create', scenario: 'prototype', title: 'Entry Validation' });
    await service.write(project.id, {
      requestId: 'exp-entry-files',
      expectedRevision: project.revision,
      files: [
        { path: 'diagram.svg', content: '<svg xmlns="http://www.w3.org/2000/svg"><script>fetch("http://127.0.0.1:9/x")</script></svg>' },
        { path: 'notes.txt', content: 'plain text' },
      ],
    });

    for (const format of ['png', 'pdf', 'pptx'] as const) {
      await assert.rejects(
        () => service.exportProject(project.id, { format, filePath: 'diagram.svg' }),
        (error: unknown) => error instanceof DesignError && error.code === 'INVALID_ARGUMENT' && error.status === 400,
        `${format} export must reject SVG entry because isolated HTML CSP only applies to text/html`,
      );
      await assert.rejects(
        () => service.exportProject(project.id, { format, filePath: 'notes.txt' }),
        (error: unknown) => error instanceof DesignError && error.code === 'INVALID_ARGUMENT' && error.status === 400,
        `${format} export must reject text entry`,
      );
      await assert.rejects(
        () => service.exportProject(project.id, { format, filePath: 'missing.html' }),
        (error: unknown) => error instanceof DesignError && error.code === 'NOT_FOUND' && error.status === 404,
        `${format} export must reject missing entry`,
      );
    }
  } finally {
    await cleanup();
  }
});

test('visual export isolates network traffic against loopback SSRF probes and reports blocked external resources', { timeout: 60_000 }, async t => {
  if (!await browserExecutable().catch(() => null)) {
    t.skip('Chrome or Chromium is unavailable');
    return;
  }
  const { dir, service, cleanup } = await tempService();
  let probeTcpHits = 0;
  let probeHttpHits = 0;
  const probeEvents: string[] = [];
  const probeServer = http.createServer((req, res) => {
    probeHttpHits++;
    probeEvents.push(`http ${req.method} ${req.url}`);
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ssrf-hit');
  });
  probeServer.on('connection', socket => {
    probeTcpHits++;
    probeEvents.push(`tcp ${socket.remoteAddress}:${socket.remotePort}`);
  });
  await new Promise<void>(resolve => probeServer.listen(0, '127.0.0.1', () => resolve()));
  const { port: probePort } = probeServer.address() as { port: number };
  const probeOrigin = `http://127.0.0.1:${probePort}`;

  const apiServer = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const chunks: Buffer[] = [];
    const readBody = async () => {
      for await (const chunk of req) chunks.push(chunk as Buffer);
      return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    };
    const handled = await designHttp(req, res, url, dir, 'http://127.0.0.1', readBody);
    if (!handled) { res.writeHead(404); res.end(); }
  });
  await new Promise<void>(resolve => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port: apiPort } = apiServer.address() as { port: number };

  try {
    const project = await service.create({ requestId: 'ssrf-create', scenario: 'deck', title: 'SSRF Isolation Deck' });
    await service.write(project.id, {
      requestId: 'ssrf-write',
      expectedRevision: project.revision,
      files: [{
        path: 'index.html',
        content: `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <link rel="preconnect" href="${probeOrigin}" />
  <link rel="preconnect" href="https://127.0.0.1:${probePort}" />
  <link rel="dns-prefetch" href="https://ssrf-probe.invalid" />
  <link rel="stylesheet" href="${probeOrigin}/external.css" />
  <style>
    @font-face { font-family: BlockedFont; src: url("${probeOrigin}/blocked.woff2"); }
    html, body { margin: 0; font-family: BlockedFont, sans-serif; }
    .slide { display: none; width: 1920px; height: 1080px; background: #102040; color: #fff; }
    .slide.active { display: block; }
  </style>
</head>
<body>
  <section class="slide active">
    <h1>Slide One</h1>
    <img src="${probeOrigin}/pixel.png" alt="" />
    <iframe src="${probeOrigin}/ssrf-probe"></iframe>
  </section>
  <section class="slide">
    <h1>Slide Two</h1>
  </section>
  <script>
    fetch('${probeOrigin}/ssrf-fetch').catch(() => {});
    try { navigator.sendBeacon('${probeOrigin}/ssrf-beacon', '1'); } catch {}
    try { new WebSocket('ws://127.0.0.1:${probePort}/ssrf-ws'); } catch {}
    try { window.open('${probeOrigin}/ssrf-popup'); } catch {}
  </script>
</body>
</html>`,
      }],
    });

    const pdf = await service.exportProject(project.id, { format: 'pdf' });
    assert.equal(pdf.data.subarray(0, 4).toString('utf8'), '%PDF');
    assert.equal(probeTcpHits, 0, 'PDF export must make zero TCP connections to external/loopback probe');
    assert.equal(probeHttpHits, 0, 'PDF export must make zero HTTP requests to external/loopback probe');
    assert.ok((pdf as { blockedExternalResources?: string[] }).blockedExternalResources?.length, 'PDF export should report blocked external resources');
    assert.ok((pdf as { warnings?: string[] }).warnings?.length, 'PDF export should report a missing-resource warning');

    const png = await service.exportProject(project.id, { format: 'png' });
    assert.deepEqual(png.data.subarray(0, 4), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    assert.equal(probeTcpHits, 0, 'PNG export must make zero TCP connections to external/loopback probe');
    assert.equal(probeHttpHits, 0, 'PNG export must make zero HTTP requests to external/loopback probe');

    const pptx = await service.exportProject(project.id, { format: 'pptx' });
    assert.equal(pptx.data.subarray(0, 2).toString('utf8'), 'PK');
    const pptxEntries = readProjectZip(pptx.data);
    assert.ok(pptxEntries.has('ppt/slides/slide1.xml'));
    assert.ok(pptxEntries.has('ppt/slides/slide2.xml'));
    assert.equal(probeTcpHits, 0, 'PPTX export must make zero TCP connections to external/loopback probe');
    assert.equal(probeHttpHits, 0, 'PPTX export must make zero HTTP requests to external/loopback probe');

    // HTTP endpoint surfaces warning headers when external resources are blocked.
    const httpRes = await fetch(`http://127.0.0.1:${apiPort}/api/design/projects/${project.id}/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'pdf' }),
    });
    assert.equal(httpRes.status, 200);
    assert.ok(Number(httpRes.headers.get('x-openmotion-blocked-external-resources')) > 0);
    assert.match(httpRes.headers.get('x-openmotion-export-warning') ?? '', /blocked/i);
    assert.equal(probeTcpHits, 0, `HTTP PDF export must make zero TCP connections (${probeEvents.join('; ')})`);
    assert.equal(probeHttpHits, 0, `HTTP PDF export must make zero HTTP requests (${probeEvents.join('; ')})`);

    // MCP dispatch returns blockedExternalResources and warnings.
    const mcpResult = await dispatchDesignTool('motion_design_project', {
      action: 'export', projectId: project.id, format: 'png',
    }, dir, 'http://127.0.0.1') as { blockedExternalResources?: string[]; warnings?: string[] };
    assert.ok(mcpResult.blockedExternalResources?.length);
    assert.ok(mcpResult.warnings?.length);
    assert.equal(probeTcpHits, 0, `MCP PNG export must make zero TCP connections (${probeEvents.join('; ')})`);
    assert.equal(probeHttpHits, 0, `MCP PNG export must make zero HTTP requests (${probeEvents.join('; ')})`);
  } finally {
    await new Promise<void>(resolve => apiServer.close(() => resolve()));
    await new Promise<void>(resolve => probeServer.close(() => resolve()));
    await cleanup();
  }
});

test('visual export renders local images, local fonts, data/blob images, and multi-slide decks cleanly under isolation', { timeout: 60_000 }, async t => {
  if (!await browserExecutable().catch(() => null)) {
    t.skip('Chrome or Chromium is unavailable');
    return;
  }
  const { service, cleanup } = await tempService();
  try {
    const project = await service.create({ requestId: 'local-assets-create', scenario: 'deck', title: 'Local Assets Deck' });
    // Tiny valid 1x1 PNG pixel for both local file and inline data/blob URLs.
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    await mkdir(path.join(project.path, 'assets'), { recursive: true });
    await mkdir(path.join(project.path, 'fonts'), { recursive: true });
    await writeFile(path.join(project.path, 'assets/badge.png'), tinyPng);
    await copyFile(path.resolve('tests/fixtures/fonts/orbitron.ttf'), path.join(project.path, 'fonts/orbitron.ttf'));

    const hydrated = await service.get(project.id);
    const dataUri = `data:image/png;base64,${tinyPng.toString('base64')}`;
    await service.write(project.id, {
      requestId: 'local-assets-write',
      expectedRevision: hydrated.revision,
      files: [
        { path: 'theme.css', content: ':root { --theme-ready: 1; } html, body { margin: 0; padding: 0; }' },
        { path: 'data.json', content: JSON.stringify({ ok: true }) },
        {
          path: 'reference-ok.html',
          content: '<!doctype html><html><body style="margin:0;width:1920px;height:1080px;background:#0a9955"></body></html>',
        },
        {
          path: 'index.html',
          content: `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <link rel="stylesheet" href="./theme.css?v=1" />
  <style>
    @font-face {
      font-family: 'LocalOrbitron';
      src: url('./fonts/orbitron.ttf') format('truetype');
    }
    .slide { display: none; width: 1920px; height: 1080px; font-family: 'LocalOrbitron', monospace; }
    .slide.active { display: block; }
    #status { width: 1920px; height: 1080px; background: #cc2222; }
    #slide-two { background: #1c4ed8; color: #fff; }
  </style>
</head>
<body>
  <section class="slide active" id="status">
    <img id="local-img" src="./assets/badge.png" alt="" style="opacity:0" />
    <img id="data-img" src="${dataUri}" alt="" style="opacity:0" />
    <img id="blob-img" alt="" style="opacity:0" />
  </section>
  <section class="slide" id="slide-two">
    <h1>Slide Two</h1>
  </section>
  <script type="application/json" id="speaker-notes">["First slide note", "Second slide note"]</script>
  <script>
    (async () => {
      const waitImg = img => img.complete && img.naturalWidth > 0
        ? Promise.resolve(true)
        : new Promise(resolve => {
            img.addEventListener('load', () => resolve(img.naturalWidth > 0), { once: true });
            img.addEventListener('error', () => resolve(false), { once: true });
          });
      const blobBytes = Uint8Array.from(atob('${tinyPng.toString('base64')}'), ch => ch.charCodeAt(0));
      const blobImg = document.getElementById('blob-img');
      blobImg.src = URL.createObjectURL(new Blob([blobBytes], { type: 'image/png' }));

      const [localOk, dataOk, blobOk, jsonRes, fontFaces] = await Promise.all([
        waitImg(document.getElementById('local-img')),
        waitImg(document.getElementById('data-img')),
        waitImg(blobImg),
        fetch('./data.json').then(r => r.json()).catch(() => ({ ok: false })),
        document.fonts.load('48px "LocalOrbitron"').catch(() => []),
      ]);
      const cssOk = getComputedStyle(document.documentElement).getPropertyValue('--theme-ready').trim() === '1';
      if (localOk && dataOk && blobOk && jsonRes.ok === true && cssOk && fontFaces.length > 0) {
        document.getElementById('status').style.background = '#0a9955';
      }
    })();
  </script>
</body>
</html>`,
        },
      ],
    });

    const referencePng = await service.exportProject(project.id, { format: 'png', filePath: 'reference-ok.html' });
    const exportedPng = await service.exportProject(project.id, { format: 'png' });
    assert.deepEqual(exportedPng.data, referencePng.data, 'Local CSS, image, font, JSON fetch, data: image and blob: image must all load in isolated export');
    assert.equal(exportedPng.blockedExternalResources, undefined);
    assert.equal(exportedPng.warnings, undefined);

    const exportedPdf = await service.exportProject(project.id, { format: 'pdf' });
    assert.equal(exportedPdf.data.subarray(0, 4).toString('utf8'), '%PDF');
    assert.equal(exportedPdf.blockedExternalResources, undefined);

    const exportedPptx = await service.exportProject(project.id, { format: 'pptx' });
    assert.equal(exportedPptx.data.subarray(0, 2).toString('utf8'), 'PK');
    const pptxFiles = readProjectZip(exportedPptx.data);
    assert.ok(pptxFiles.has('ppt/slides/slide1.xml'));
    assert.ok(pptxFiles.has('ppt/slides/slide2.xml'));
    assert.ok(pptxFiles.has('ppt/notesSlides/notesSlide1.xml'));
    assert.ok(pptxFiles.has('ppt/notesSlides/notesSlide2.xml'));
    assert.equal(exportedPptx.blockedExternalResources, undefined);

    // Same-snapshot HTML iframe shells (used by shipped dashboard templates) render cleanly while staying isolated.
    const shellProject = await service.create({ requestId: 'iframe-shell-create', scenario: 'deck', title: 'Iframe Shell' });
    await service.write(shellProject.id, {
      requestId: 'iframe-shell-write',
      expectedRevision: shellProject.revision,
      files: [
        {
          path: 'index.html',
          content: '<!doctype html><html><head><style>html,body{margin:0;width:1920px;height:1080px;background:#cc2222}iframe{width:100%;height:100%;border:0;display:block}</style></head><body><iframe src="./assets/template.html"></iframe></body></html>',
        },
        {
          path: 'assets/template.html',
          content: '<!doctype html><html><body style="margin:0;width:1920px;height:1080px;background:#0a9955"></body></html>',
        },
      ],
    });
    const shellPng = await service.exportProject(shellProject.id, { format: 'png' });
    assert.deepEqual(shellPng.data, referencePng.data, 'Same-snapshot HTML iframe shell must render inner HTML template');
    assert.equal(shellPng.blockedExternalResources, undefined);
  } finally {
    await cleanup();
  }
});

test('launchDesignHeadlessBrowser keeps sandbox enabled by default and allows downgrade only on opted-in Linux exports', async () => {
  const launched: Array<Record<string, unknown>> = [];
  const probes: string[] = [];
  let active = true;
  let browserClosed = 0;
  const fakeBrowser = {
    async newPage() {
      return {
        async goto(url: string) { probes.push(url); },
        async waitForFunction() { return { async jsonValue() { return { active }; } }; },
        async close() {},
      };
    },
    async close() { browserClosed++; },
  } as any;
  const okPuppeteer = {
    launch: async (opts: Record<string, unknown>) => {
      launched.push(opts);
      return fakeBrowser;
    },
  };

  for (const platform of ['linux', 'darwin', 'win32'] as const) {
    launched.length = 0;
    await launchDesignHeadlessBrowser(okPuppeteer, {
      executablePath: '/usr/bin/chrome',
      mode: 'export',
      allowedOrigin: 'http://127.0.0.1:45678',
      env: {},
      platform,
    });
    assert.equal(launched.length, 1);
    const args = launched[0].args as string[];
    assert.equal(launched[0].pipe, true);
    assert.ok(args.includes('--force-webrtc-ip-handling-policy=disable_non_proxied_udp'));
    assert.ok(args.includes('--disable-background-networking'));
    assert.ok(args.includes('--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'));
    assert.ok(args.includes('--proxy-server=http://127.0.0.1:45678'));
    assert.ok(args.includes('--proxy-bypass-list=<-loopback>;127.0.0.1:45678'));
    assert.ok(!args.includes('--no-sandbox'), `default ${platform} launch must keep sandbox enabled`);
    assert.ok(!args.includes('--disable-gpu-sandbox'), `default ${platform} launch must not disable GPU sandbox`);
    assert.ok(!args.includes('--disable-setuid-sandbox'));
  }
  assert.deepEqual(probes, ['chrome://sandbox/']);

  active = false;
  await assert.rejects(
    () => launchDesignHeadlessBrowser(okPuppeteer, {
      executablePath: '/usr/bin/chrome',
      mode: 'export',
      allowedOrigin: 'http://127.0.0.1:45678',
      env: {},
      platform: 'linux',
    }),
    (error: unknown) => error instanceof DesignError
      && error.code === 'UNSUPPORTED'
      && error.status === 503
      && error.message.includes('Could not verify active Chromium PID and network namespaces and Seccomp-BPF sandboxing'),
  );
  assert.equal(browserClosed, 1);
  active = true;

  // Linux sandbox startup error must NOT silently auto-fallback to --no-sandbox.
  let attempts = 0;
  const failingPuppeteer = {
    launch: async () => {
      attempts++;
      throw new Error('Failed to launch the browser process: No usable sandbox / zygote namespace error');
    },
  };
  await assert.rejects(
    () => launchDesignHeadlessBrowser(failingPuppeteer, {
      executablePath: '/usr/bin/chrome',
      mode: 'export',
      allowedOrigin: 'http://127.0.0.1:45678',
      env: {},
      platform: 'linux',
    }),
    (error: unknown) => error instanceof DesignError
      && error.code === 'UNSUPPORTED'
      && error.status === 503
      && error.message.includes('unprivileged user namespaces')
      && !error.message.includes('OPENDESIGN_ALLOW_UNSANDBOXED_EXPORT=1'),
  );
  assert.equal(attempts, 1, 'must fail closed without automatic --no-sandbox retry');

  // Explicit opt-in applies only on Linux + export mode.
  assert.equal(allowDesignExportNoSandbox({ OPENDESIGN_ALLOW_UNSANDBOXED_EXPORT: '1' }, 'linux'), true);
  assert.equal(allowDesignExportNoSandbox({ OPENDESIGN_ALLOW_UNSANDBOXED_EXPORT: '1' }, 'darwin'), false);
  assert.equal(allowDesignExportNoSandbox({ OPENDESIGN_ALLOW_UNSANDBOXED_EXPORT: '1' }, 'win32'), false);
  assert.equal(allowDesignExportNoSandbox({ OPENDESIGN_ALLOW_UNSANDBOXED_EXPORT: 'true' }, 'linux'), false);

  launched.length = 0;
  probes.length = 0;
  await launchDesignHeadlessBrowser(okPuppeteer, {
    executablePath: '/usr/bin/chrome',
    mode: 'export',
    allowedOrigin: 'http://127.0.0.1:45678',
    env: { OPENDESIGN_ALLOW_UNSANDBOXED_EXPORT: '1' },
    platform: 'linux',
  });
  assert.match(designExportSandboxWarning({ OPENDESIGN_ALLOW_UNSANDBOXED_EXPORT: '1' }, 'linux') ?? '', /WARNING: Chromium sandbox disabled/);
  assert.equal(designExportSandboxWarning({}, 'linux'), undefined);
  const linuxOptInArgs = launched[0].args as string[];
  assert.ok(linuxOptInArgs.includes('--no-sandbox'));
  assert.ok(linuxOptInArgs.includes('--disable-setuid-sandbox'));
  assert.ok(!linuxOptInArgs.includes('--disable-gpu-sandbox'));
  assert.deepEqual(probes, []);

  for (const mode of ['cloud', 'hybrid', 'unknown']) {
    const env = { APP_DEPLOYMENT_MODE: mode, OPENDESIGN_ALLOW_UNSANDBOXED_EXPORT: '1' };
    assert.match(designExportSandboxWarning(env, 'linux') ?? '', /WARNING: Ignoring/);
    assert.equal(allowDesignExportNoSandbox(env, 'linux'), false);
    launched.length = 0;
    await launchDesignHeadlessBrowser(okPuppeteer, {
      executablePath: '/usr/bin/chrome',
      mode: 'export',
      allowedOrigin: 'http://127.0.0.1:45678',
      env,
      platform: 'linux',
    });
    const args = launched[0].args as string[];
    assert.ok(!args.includes('--no-sandbox'));
    assert.ok(!args.includes('--disable-setuid-sandbox'));
  }

  // Non-Linux export and comment-preview NEVER drop the sandbox even when the env var is set.
  for (const platform of ['darwin', 'win32'] as const) {
    launched.length = 0;
    await launchDesignHeadlessBrowser(okPuppeteer, {
      executablePath: '/usr/bin/chrome',
      mode: 'export',
      allowedOrigin: 'http://127.0.0.1:45678',
      env: { OPENDESIGN_ALLOW_UNSANDBOXED_EXPORT: '1' },
      platform,
    });
    const args = launched[0].args as string[];
    assert.ok(!args.includes('--no-sandbox'), `export on ${platform} must never disable sandbox`);
    assert.ok(!args.includes('--disable-setuid-sandbox'));
  }
  launched.length = 0;
  probes.length = 0;
  await launchDesignHeadlessBrowser(okPuppeteer, {
    executablePath: '/usr/bin/chrome',
    mode: 'comment-preview',
    env: { OPENDESIGN_ALLOW_UNSANDBOXED_EXPORT: '1' },
    platform: 'linux',
  });
  const previewArgs = launched[0].args as string[];
  assert.ok(!previewArgs.includes('--no-sandbox'), 'comment-preview on linux must never disable sandbox');
  assert.ok(!previewArgs.includes('--disable-setuid-sandbox'));
  assert.deepEqual(probes, ['chrome://sandbox/']);

  active = false;
  await assert.rejects(
    () => launchDesignHeadlessBrowser(okPuppeteer, {
      executablePath: '/usr/bin/chrome',
      mode: 'comment-preview',
      env: { OPENDESIGN_ALLOW_UNSANDBOXED_EXPORT: '1' },
      platform: 'linux',
    }),
    /Could not verify active Chromium PID and network namespaces and Seccomp-BPF sandboxing/,
  );
  assert.equal(browserClosed, 2);
});

test('isAllowedVisualExportRequest enforces snapshot-only origins, single entry navigation, and CSP-scoped data/blob types', () => {
  const baseUrl = 'http://127.0.0.1:41234';
  const pageUrl = `${baseUrl}/index.html`;

  assert.equal(isAllowedVisualExportRequest({
    url: pageUrl, baseUrl, pageUrl, resourceType: 'document', isNavigation: true, isMainFrame: true, loadedEntry: false,
  }), true);
  assert.equal(isAllowedVisualExportRequest({
    url: pageUrl, baseUrl, pageUrl, resourceType: 'document', isNavigation: true, isMainFrame: true, loadedEntry: true,
  }), false, 'second main-frame navigation must be blocked');
  assert.equal(isAllowedVisualExportRequest({
    url: `${baseUrl}/other.html`, baseUrl, pageUrl, resourceType: 'document', isNavigation: true, isMainFrame: true, loadedEntry: false,
  }), false, 'navigation to non-entry page must be blocked');
  assert.equal(isAllowedVisualExportRequest({
    url: `${baseUrl}/assets/template.html`, baseUrl, pageUrl, resourceType: 'document', isNavigation: true, isMainFrame: false, loadedEntry: true, subframeNavigations: 0,
  }), true, 'same-snapshot HTML subframe must be allowed for iframe-shell templates');
  assert.equal(isAllowedVisualExportRequest({
    url: pageUrl, baseUrl, pageUrl, resourceType: 'document', isNavigation: true, isMainFrame: false, loadedEntry: true, subframeNavigations: 0,
  }), false, 'self-embedding subframe must be blocked');
  assert.equal(isAllowedVisualExportRequest({
    url: `${baseUrl}/diagram.svg`, baseUrl, pageUrl, resourceType: 'document', isNavigation: true, isMainFrame: false, loadedEntry: true, subframeNavigations: 0,
  }), false, 'non-HTML local subframe must be blocked');
  assert.equal(isAllowedVisualExportRequest({
    url: `${baseUrl}/assets/template.html`, baseUrl, pageUrl, resourceType: 'document', isNavigation: true, isMainFrame: false, loadedEntry: true, subframeNavigations: 16,
  }), false, 'subframe navigations beyond the cap must be blocked');
  assert.equal(isAllowedVisualExportRequest({
    url: 'http://127.0.0.1:43610/ssrf-probe', baseUrl, pageUrl, resourceType: 'document', isNavigation: true, isMainFrame: false, loadedEntry: true, subframeNavigations: 0,
  }), false, 'external/other-port subframe navigation must be blocked');

  assert.equal(isAllowedVisualExportRequest({
    url: `${baseUrl}/styles.css?v=2`, baseUrl, pageUrl, resourceType: 'stylesheet', isNavigation: false, isMainFrame: true, loadedEntry: true,
  }), true);
  assert.equal(isAllowedVisualExportRequest({
    url: 'http://127.0.0.1:43610/ssrf', baseUrl, pageUrl, resourceType: 'fetch', isNavigation: false, isMainFrame: true, loadedEntry: true,
  }), false);
  assert.equal(isAllowedVisualExportRequest({
    url: 'http://127.0.0.1:41234.evil.example/x.js', baseUrl, pageUrl, resourceType: 'script', isNavigation: false, isMainFrame: true, loadedEntry: true,
  }), false);
  assert.equal(isAllowedVisualExportRequest({
    url: 'file:///etc/passwd', baseUrl, pageUrl, resourceType: 'fetch', isNavigation: false, isMainFrame: true, loadedEntry: true,
  }), false);

  assert.equal(isAllowedVisualExportRequest({
    url: 'data:image/png;base64,AA==', baseUrl, pageUrl, resourceType: 'image', isNavigation: false, isMainFrame: true, loadedEntry: true,
  }), true);
  assert.equal(isAllowedVisualExportRequest({
    url: 'data:font/woff2;base64,AA==', baseUrl, pageUrl, resourceType: 'font', isNavigation: false, isMainFrame: true, loadedEntry: true,
  }), true);
  assert.equal(isAllowedVisualExportRequest({
    url: 'data:audio/wav;base64,AA==', baseUrl, pageUrl, resourceType: 'media', isNavigation: false, isMainFrame: true, loadedEntry: true,
  }), true);
  assert.equal(isAllowedVisualExportRequest({
    url: 'data:text/javascript,alert(1)', baseUrl, pageUrl, resourceType: 'script', isNavigation: false, isMainFrame: true, loadedEntry: true,
  }), false);
  assert.equal(isAllowedVisualExportRequest({
    url: 'data:text/html,<h1>x</h1>', baseUrl, pageUrl, resourceType: 'document', isNavigation: false, isMainFrame: true, loadedEntry: true,
  }), false);

  assert.equal(isAllowedVisualExportRequest({
    url: 'blob:null/1234-5678', baseUrl, pageUrl, resourceType: 'image', isNavigation: false, isMainFrame: true, loadedEntry: true,
  }), true);
  assert.equal(isAllowedVisualExportRequest({
    url: `blob:${baseUrl}/1234-5678`, baseUrl, pageUrl, resourceType: 'media', isNavigation: false, isMainFrame: true, loadedEntry: true,
  }), true);
  assert.equal(isAllowedVisualExportRequest({
    url: 'blob:null/1234-5678', baseUrl, pageUrl, resourceType: 'script', isNavigation: false, isMainFrame: true, loadedEntry: true,
  }), false);
  assert.equal(isAllowedVisualExportRequest({
    url: 'blob:null/1234-5678', baseUrl, pageUrl, resourceType: 'font', isNavigation: false, isMainFrame: true, loadedEntry: true,
  }), false);
  assert.equal(isAllowedVisualExportRequest({
    url: 'blob:https://evil.example/1234-5678', baseUrl, pageUrl, resourceType: 'image', isNavigation: false, isMainFrame: true, loadedEntry: true,
  }), false);
});

test('blocked-resource warnings report exact totals and stay well formed when samples are truncated', () => {
  const urls = (count: number) => Array.from({ length: count }, (_, index) => `https://cdn${index}.example/app.css`);

  // One resource: no "more" suffix, no stray punctuation.
  const single = buildBlockedResourceWarning(urls(1));
  assert.equal(
    single,
    'Isolated export blocked 1 external resource(s): https://cdn0.example/app.css. Bundle local copies in the project if they are required.',
  );

  // Up to three resources are previewed without a remainder count.
  for (const count of [2, 3]) {
    const warning = buildBlockedResourceWarning(urls(count));
    assert.match(warning, new RegExp(`blocked ${count} external resource\\(s\\): `));
    assert.doesNotMatch(warning, /more/);
  }

  // Above the preview length the remainder is the real difference.
  for (const count of [5, 20]) {
    const warning = buildBlockedResourceWarning(urls(count), count);
    assert.ok(warning.includes(` (+${count - 3} more)`), warning);
  }

  // 25 blocked URLs but only 20 stored samples: the total still comes from the counter.
  const truncatedSamples = urls(20);
  const truncated = buildBlockedResourceWarning(truncatedSamples, 25);
  assert.ok(truncated.startsWith('Isolated export blocked 25 external resource(s): '), truncated);
  assert.ok(truncated.includes(' (+22 more)'), truncated);
  assert.doesNotMatch(truncated, /\+1[0-9]+\+/, 'must never render a malformed "(+N+ more)" remainder');

  // Only the higher tracking cap produces a lower-bound label, stated in words.
  const lowerBound = buildBlockedResourceWarning(truncatedSamples, 500, true);
  assert.ok(lowerBound.startsWith('Isolated export blocked at least 500 external resource(s): '), lowerBound);
  assert.ok(lowerBound.includes(' (+497 or more)'), lowerBound);
  assert.doesNotMatch(lowerBound, /\+\+|\+\d+\+/);

  // A total lower than the stored samples is clamped instead of producing a negative remainder.
  assert.ok(buildBlockedResourceWarning(urls(4), 2).includes('blocked 4 external resource(s)'));
});

test('exportProject reports an accurate blocked-resource count above the stored sample cap', { timeout: 90_000 }, async t => {
  if (!await browserExecutable().catch(() => null)) {
    t.skip('Chrome or Chromium is unavailable');
    return;
  }
  const { dir, service, cleanup } = await tempService();
  const probe = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end();
  });
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', () => resolve()));
  const probeOrigin = `http://127.0.0.1:${(probe.address() as { port: number }).port}`;
  const apiServer = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const chunks: Buffer[] = [];
    const readBody = async () => {
      for await (const chunk of req) chunks.push(chunk as Buffer);
      return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    };
    const handled = await designHttp(req, res, url, dir, 'http://127.0.0.1', readBody);
    if (!handled) { res.writeHead(404); res.end(); }
  });
  await new Promise<void>(resolve => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port: apiPort } = apiServer.address() as { port: number };
  try {
    const project = await service.create({ requestId: 'blocked-count-create', scenario: 'prototype', title: 'Blocked Count' });
    const images = Array.from({ length: 25 }, (_, index) => `<img src="${probeOrigin}/pixel-${index}.png" alt="" />`).join('\n    ');
    await service.write(project.id, {
      requestId: 'blocked-count-write',
      expectedRevision: project.revision,
      files: [{
        path: 'index.html',
        content: `<!doctype html><html><head><style>html,body{margin:0;width:1440px;height:900px}</style></head><body>\n    ${images}\n  </body></html>`,
      }],
    });

    const exported = await service.exportProject(project.id, { format: 'png' });
    assert.equal(exported.blockedExternalResources?.length, 20, 'only the sample cap is returned');
    assert.equal(exported.blockedExternalResourceCount, 25, 'the reported count reflects every unique blocked URL');
    assert.equal(exported.blockedExternalCountIsLowerBound, undefined);
    const warning = exported.warnings?.[0] ?? '';
    assert.ok(warning.startsWith('Isolated export blocked 25 external resource(s): '), warning);
    assert.ok(warning.includes(' (+22 more)'), warning);
    assert.doesNotMatch(warning, /\+\d+\+/);

    // The HTTP endpoint exposes the same accurate total.
    const res = await fetch(`http://127.0.0.1:${apiPort}/api/design/projects/${project.id}/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format: 'png' }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-openmotion-blocked-external-resources'), '25');
    assert.match(res.headers.get('x-openmotion-export-warning') ?? '', /blocked 25 external resource\(s\)/);
    await res.arrayBuffer();
  } finally {
    await new Promise<void>(resolve => apiServer.close(() => resolve()));
    await new Promise<void>(resolve => probe.close(() => resolve()));
    await cleanup();
  }
});

test('poster and document scenarios scaffold, normalize aliases, filter lists, and round-trip via Open Design ZIP (OPEND-6587)', async () => {
  const { dir, service, cleanup } = await tempService();
  try {
    const poster = await service.create({ requestId: 'poster-create-1', scenario: 'poster', title: 'Summer Launch' });
    assert.equal(poster.scenario, 'poster');
    assert.equal(poster.entry, 'index.html');
    const posterHtml = (await service.readFile(poster.id, 'index.html')).content;
    assert.match(posterHtml, /data-scenario="poster"/);
    assert.match(posterHtml, /Summer Launch/);

    const doc = await service.create({ requestId: 'doc-create-1', scenario: 'document', title: 'Q3 Strategy' });
    assert.equal(doc.scenario, 'document');
    assert.equal(doc.entry, 'index.html');
    const docHtml = (await service.readFile(doc.id, 'index.html')).content;
    assert.match(docHtml, /<article>/);
    assert.match(docHtml, /@media print/);

    const fromSlides = await service.create({ requestId: 'slides-alias-1', scenario: 'slides', title: 'Weekly Sync' });
    assert.equal(fromSlides.scenario, 'deck');
    const fromPpt = await service.create({ requestId: 'ppt-alias-1', scenario: 'ppt', title: 'Investor Pitch' });
    assert.equal(fromPpt.scenario, 'deck');
    const fromDocAlias = await service.create({ requestId: 'doc-alias-1', scenario: 'doc', title: 'Spec Draft' });
    assert.equal(fromDocAlias.scenario, 'document');

    assert.equal((await service.list({ scenario: 'poster' })).length, 1);
    assert.equal((await service.list({ scenario: 'document' })).length, 2);
    assert.equal((await service.list({ scenario: 'slides' })).length, 2);

    const exportedPoster = await service.exportProject(poster.id, { format: 'open-design' });
    const posterZip = path.join(dir, 'poster-roundtrip.zip');
    await writeFile(posterZip, exportedPoster.data);
    const importedPoster = await service.importPath(posterZip);
    assert.equal(importedPoster.length, 1);
    assert.equal(importedPoster[0].scenario, 'poster');

    const exportedDoc = await service.exportProject(doc.id, { format: 'open-design' });
    const docZip = path.join(dir, 'doc-roundtrip.zip');
    await writeFile(docZip, exportedDoc.data);
    const importedDoc = await service.importPath(docZip);
    assert.equal(importedDoc.length, 1);
    assert.equal(importedDoc[0].scenario, 'document');
  } finally {
    await cleanup();
  }
});

test('create rejects unknown design scenarios across service and HTTP API (OPEND-6587)', async () => {
  const { dir, service, cleanup } = await tempService();
  const apiServer = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const readBody = async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    };
    const handled = await designHttp(req, res, url, dir, 'http://127.0.0.1', readBody);
    if (!handled) { res.writeHead(404); res.end(); }
  });
  await new Promise<void>(resolve => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port } = apiServer.address() as { port: number };
  try {
    await assert.rejects(
      () => service.create({ requestId: 'invalid-scenario-1', scenario: 'spaceship' }),
      (err: unknown) => err instanceof DesignError && err.code === 'INVALID_ARGUMENT' && err.status === 400,
    );
    await assert.rejects(
      () => service.create({ requestId: 'invalid-scenario-blank', scenario: '   ' }),
      (err: unknown) => err instanceof DesignError && err.code === 'INVALID_ARGUMENT' && err.status === 400,
    );

    const res = await fetch(`http://127.0.0.1:${port}/api/design/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario: 'spaceship', title: 'Bad Scenario' }),
    });
    assert.equal(res.status, 400);
    const payload = await res.json() as { error?: { code?: string; message?: string } };
    assert.equal(payload.error?.code, 'INVALID_ARGUMENT');
    assert.match(payload.error?.message ?? '', /spaceship/);
    assert.equal((await service.list()).length, 0);
  } finally {
    await new Promise<void>(resolve => apiServer.close(() => resolve()));
    await cleanup();
  }
});

test('applyDesignSystem writes DESIGN.md + tokens.css + link onto existing projects, preserves HTML, and keeps catalog HTTP routes intact', async () => {
  const { dir, service, cleanup } = await tempService();
  const apiServer = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const handled = await designHttp(req, res, url, dir, 'http://127.0.0.1', async () => ({}));
    if (!handled) { res.writeHead(404); res.end(); }
  });
  await new Promise<void>(resolve => apiServer.listen(0, '127.0.0.1', () => resolve()));
  const { port } = apiServer.address() as { port: number };
  try {
    // 1. Create a blank project without a design system and author custom HTML content.
    const created = await service.create({ requestId: 'apply-ds-create', scenario: 'prototype', title: 'Custom App' });
    assert.equal(created.designSystemId, null);
    const customHtml = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Custom App</title><style>body { color: var(--fg); background: var(--bg); }</style></head><body><main id="app"><h1>Hand-crafted UI</h1></main><script>window.__custom = 42;</script></body></html>';
    const authored = await service.write(created.id, {
      requestId: 'apply-ds-write',
      expectedRevision: created.revision,
      files: [{ path: 'index.html', content: customHtml }],
      summary: 'Author custom prototype',
    });

    // 2. Apply 'stripe' design system to the existing project.
    const applied = await service.applyDesignSystem(created.id, 'stripe', {
      requestId: 'apply-ds-stripe',
      expectedRevision: authored.project.revision,
    });
    assert.equal(applied.designSystemId, 'stripe');
    assert.equal(applied.project.designSystemId, 'stripe');
    assert.equal(applied.version.label, 'v3');
    assert.equal(applied.linkedEntry, 'index.html');
    assert.deepEqual(applied.files.sort(), ['DESIGN.md', 'index.html', 'tokens.css']);

    const htmlAfter = (await service.readFile(created.id, 'index.html')).content;
    assert.ok(htmlAfter.includes('<link rel="stylesheet" href="./tokens.css" />'));
    assert.ok(htmlAfter.includes('Hand-crafted UI'));
    assert.ok(htmlAfter.includes('window.__custom = 42;'));
    const tokensAfter = (await service.readFile(created.id, 'tokens.css')).content;
    assert.ok(tokensAfter.includes('--bg'));
    const mdAfter = (await service.readFile(created.id, 'DESIGN.md')).content;
    assert.ok(mdAfter.length > 50);

    // Deterministic Design System audit passes immediately after server-side apply.
    const checkResult = await service.check(created.id);
    assert.equal(checkResult.ok, true, JSON.stringify(checkResult.issues));
    assert.equal(checkResult.designSystemAudit?.ok, true);
    assert.equal(checkResult.designSystemAudit?.designSystemId, 'stripe');

    // Replaying with the same requestId is idempotent.
    const replayed = await service.applyDesignSystem(created.id, 'stripe', {
      requestId: 'apply-ds-stripe',
      expectedRevision: authored.project.revision,
    });
    assert.equal(replayed.revision, applied.revision);
    assert.equal(replayed.version.id, applied.version.id);

    // Stale expectedRevision fails with 409 VERSION_CONFLICT.
    await assert.rejects(
      () => service.applyDesignSystem(created.id, 'apple', {
        requestId: 'apply-ds-stale',
        expectedRevision: authored.project.revision,
      }),
      (err: unknown) => err instanceof DesignError && err.code === 'VERSION_CONFLICT',
    );

    // 3. Switch to 'apple' — updates DESIGN.md + tokens.css without duplicating <link>.
    const switched = await service.applyDesignSystem(created.id, 'apple', {
      requestId: 'apply-ds-apple',
    });
    assert.equal(switched.designSystemId, 'apple');
    assert.equal(switched.project.designSystemId, 'apple');
    assert.deepEqual(switched.files.sort(), ['DESIGN.md', 'tokens.css']);
    const htmlSwitched = (await service.readFile(created.id, 'index.html')).content;
    assert.equal((htmlSwitched.match(/tokens\.css/g) ?? []).length, 1);
    assert.ok(htmlSwitched.includes('Hand-crafted UI'));

    // 4. Legacy MCP catalog tool omits entryContent and tokensCss by default, uses phase1 hints, and serves explicit referencePath.
    const tplSlim = await dispatchDesignTool('motion_design_catalog', { action: 'get_template', id: 'dashboard' }, dir, '') as Record<string, any>;
    assert.equal('entryContent' in tplSlim, false);
    assert.equal('dir' in tplSlim.template, false);
    assert.ok(Array.isArray(tplSlim.files) && tplSlim.files.length > 0);
    assert.match(tplSlim.hint, /openmotion_design_project/);
    assert.doesNotMatch(tplSlim.hint, /opendesign_/);
    const tplRef = await dispatchDesignTool('motion_design_catalog', { action: 'get_template', id: 'dashboard', referencePath: tplSlim.entry }, dir, '') as Record<string, any>;
    assert.equal('entryContent' in tplRef, false);
    assert.ok(typeof tplRef.referenceContent === 'string' && tplRef.referenceContent.length > 20);

    const sysSlim = await dispatchDesignTool('motion_design_catalog', { action: 'get_design_system', id: 'stripe' }, dir, '') as Record<string, any>;
    assert.equal('tokensCss' in sysSlim.system, false);
    assert.equal('designMd' in sysSlim.system, false);
    assert.deepEqual(sysSlim.system.files, ['DESIGN.md', 'tokens.css']);
    assert.match(sysSlim.system.installHint, /openmotion_design_project\(action="apply_design_system"/);
    assert.doesNotMatch(sysSlim.system.installHint, /opendesign_/);
    const sysRef = await dispatchDesignTool('motion_design_catalog', { action: 'get_design_system', id: 'stripe', referencePath: 'tokens.css' }, dir, '') as Record<string, any>;
    assert.equal(sysRef.referencePath, 'tokens.css');
    assert.equal(sysRef.content, tokensAfter);

    // Phase1 MCP project tool action=apply_design_system writes files server-side without echoing raw CSS/markdown.
    const phase1Applied = await dispatchDesignTool('motion_design_project', {
      action: 'apply_design_system',
      projectId: created.id,
      designSystemId: 'stripe',
      expectedRevision: switched.revision,
      requestId: 'phase1-apply-ds-1',
    }, dir, '') as Record<string, any>;
    assert.equal(phase1Applied.projectId, created.id);
    assert.equal(phase1Applied.designSystemId, 'stripe');
    assert.deepEqual((phase1Applied.files as string[]).sort(), ['DESIGN.md', 'tokens.css']);
    assert.equal('tokensCss' in phase1Applied, false);
    assert.equal('designMd' in phase1Applied, false);
    assert.ok(JSON.stringify(phase1Applied).length < 1_000);

    // 5. Studio HTTP catalog routes continue serving full system detail and template preview files directly.
    const httpSys = await fetch(`http://127.0.0.1:${port}/api/design/catalog/systems/stripe`);
    assert.equal(httpSys.status, 200);
    const httpSysJson = await httpSys.json() as { system: { id: string; designMd: string; tokensCss: string } };
    assert.equal(httpSysJson.system.id, 'stripe');
    assert.ok(httpSysJson.system.designMd.length > 50);
    assert.ok(httpSysJson.system.tokensCss.includes('--bg'));

    const httpTpl = await fetch(`http://127.0.0.1:${port}/api/design/catalog/templates/dashboard`);
    assert.equal(httpTpl.status, 200);
    const httpTplJson = await httpTpl.json() as { template: { id: string; entry: string; files: string[] } };
    assert.equal(httpTplJson.template.id, 'dashboard');
    const httpPreview = await fetch(`http://127.0.0.1:${port}/api/design/catalog/templates/dashboard/preview/${httpTplJson.template.entry}`);
    assert.equal(httpPreview.status, 200);
    assert.ok((await httpPreview.text()).length > 20);
  } finally {
    await new Promise<void>(resolve => apiServer.close(() => resolve()));
    await cleanup();
  }
});
