import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { inspectComposition } from '../../packages/edit-core/inspect.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { createMcpDomainPorts } from '../../src/entrypoints/api.ts';
import { preparePilotMotionOperation } from '../../src/mcp/pilot-motion-kernel.ts';
import { runProjectLint } from '../../src/studio/engine/lint-runner.ts';
import { lintProjectInMemory } from '../../src/studio/engine/lint-project.ts';
import { InMemoryVirtualProject } from '../../src/studio/virtual-project-store.ts';

const auth = { workspaceId: 'workspace', userId: 'user' } as AuthContext;
const projectId = 'motion';
const head = { revision: 'a'.repeat(64), currentVersionId: 'v1' };
const scene = '<div id="root" data-composition-id="root" data-width="1920" data-height="1080" data-duration="5"></div>';
const still = `<!doctype html><html><body>${scene.replace('<div ', '<div data-no-timeline ')}</body></html>`;
const timeline = 'const tl = gsap.timeline({paused:true});';

function animated(script: string) {
  return `<!doctype html><html><head><script src="https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js"></script></head>
    <body>${scene}${script}</body></html>`;
}

function snapshot(textContents: Record<string, string>, revision = head.revision) {
  const files = Object.entries(textContents).map(([path, content]) => ({
    path, blobScope: 'workspace' as const, sha256: createHash('sha256').update(content).digest('hex'),
    sizeBytes: Buffer.byteLength(content), mimeType: 'text/plain', isText: true, updatedAt: new Date(0),
  }));
  return new InMemoryVirtualProject({ projectId, projectName: 'Test', revision, files, textContents });
}

function verification(textContents: Record<string, string>, current = head, revision = head.revision) {
  const virtual = snapshot(textContents, revision);
  let captured = false;
  const ports = createMcpDomainPorts({
    workspace: { getProject: async () => captured ? current : head },
    files: {
      loadVirtualProject: async () => {
        captured = true;
        return virtual;
      },
      readTextFile: async (_auth: AuthContext, _id: string, path: string) => ({
        content: virtual.readText(path), version: 'file-v1',
      }),
    },
  } as unknown as Parameters<typeof createMcpDomainPorts>[0]);
  return (params = {}, verifier = 'lint') => preparePilotMotionOperation('opendesign_verify', {
    studio: 'motion', projectId, verifier, params,
  }).execute(auth, ports);
}

describe('Pilot Motion verification', () => {
  it('rejects verification when lint has no capacity', async () => {
    const gate = Promise.withResolvers<void>();
    const work = Array.from({ length: 5 }, () => runProjectLint(async () => {
      await gate.promise;
      return snapshot({ 'index.html': still });
    }));
    try {
      await assert.rejects(verification({ 'index.html': still })(), { code: 'SERVICE_UNAVAILABLE' });
    } finally {
      gate.resolve();
      await Promise.all(work);
    }
  });

  it('reports an actionable render blocker for a timeline assigned to the wrong global', async () => {
    const result = await verification({ 'index.html': animated(`<script>${timeline}window.__hfTimeline = tl;</script>`) })();
    assert.equal(result.ok, false);
    assert.equal(result.blocksRender, true);
    assert.ok(Number(result.errors) > 0);
    assert.ok(Array.isArray(result.diagnostics));
    assert.ok(result.diagnostics.some(d => d.severity === 'error' && d.fixHint?.includes('window.__timelines[compositionId]')));
  });

  it('accepts registered timelines and explicitly timeline-free compositions', async () => {
    const registered = animated(`<script>${timeline}window.__timelines = {}; window.__timelines["root"] = tl;</script>`);
    for (const html of [registered, still]) {
      const result = await verification({ 'index.html': html })();
      assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
      assert.equal(result.blocksRender, false);
      assert.equal(result.errors, 0);
      assert.equal(result.verifier, 'lint');
      assert.equal(result.projectId, projectId);
      assert.equal(result.revision, head.revision);
      assert.equal(result.currentVersionId, head.currentVersionId);
    }
  });

  it('checks referenced JavaScript alongside the HTML', async () => {
    const html = animated('<script src="motion.js"></script>');
    const result = await verification({ 'index.html': html, 'motion.js': timeline + 'window.__hfTimeline = tl;' })();
    assert.ok(Array.isArray(result.diagnostics));
    assert.ok(result.diagnostics.some(d => d.code === 'missing_timeline_registry'), JSON.stringify(result.diagnostics));
    assert.equal(result.ok, false);
  });

  it('includes sub-compositions by default and respects explicit root and sub-composition paths', async () => {
    const compositionPath = 'compositions/child.html';
    const verify = verification({
      'index.html': still,
      [compositionPath]: '<template>' + scene + '<script src="../motion.js"></script><link rel="stylesheet" href="../theme.css"></template>',
      'theme.css': '#root { background: url(missing.png) }',
    });
    for (const params of [{}, { compositionPath }]) {
      const result = await verify(params);
      assert.equal(result.ok, false);
      assert.ok(Array.isArray(result.diagnostics));
      assert.ok(result.diagnostics.some(d => d.code === 'missing_local_asset' && d.message.includes('motion.js')));
      assert.ok(result.diagnostics.some(d => d.code === 'missing_stylesheet_asset' && d.file === 'theme.css'));
      assert.ok(Number(result.warnings) > 0);
    }
    assert.equal((await verify({ compositionPath: 'index.html' })).ok, true);
  });

  it('applies the same template rules to a child in project and scoped lint, preserving standalone entry checks', async () => {
    const compositionPath = 'compositions/child.html';
    const child = '<template><div id="root" data-composition-id="child" data-duration="5" data-no-timeline></div></template>';
    const files = { 'index.html': still, [compositionPath]: child };
    const verify = verification(files);
    for (const params of [{}, { compositionPath }]) {
      const result = await verify(params);
      assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
      assert.equal(result.blocksRender, false);
    }
    const standalone = await lintProjectInMemory(snapshot(files), { entryFile: compositionPath });
    assert.ok(standalone.diagnostics.some(d => d.code === 'standalone_composition_wrapped_in_template'));
  });

  it('checks assets and template roles in mounted scenes outside compositions in both scopes', async () => {
    const compositionPath = 'scenes/intro.html';
    const root = still.replace('</div>', `<div id="host" data-composition-id="intro" data-composition-src="${compositionPath}"></div></div>`);
    for (const image of ['<img src="gone.png">', '']) {
      const child = scene.replace('<div ', '<div data-no-timeline ').replace('</div>', image + '</div>');
      const verify = verification({ 'index.html': root, [compositionPath]: `<template>${child}</template>` });
      for (const params of [{}, { compositionPath }]) {
        const result = await verify(params);
        assert.equal(result.ok, !image, JSON.stringify(result.diagnostics));
        assert.ok(Array.isArray(result.diagnostics));
        assert.ok(!result.diagnostics.some(d => d.code === 'standalone_composition_wrapped_in_template'));
        if (image) assert.ok(result.diagnostics.some(d =>
          d.file === compositionPath && d.code === 'missing_local_asset' && d.message.includes('gone.png')));
      }
    }
  });

  it('follows nested relative mounts once, ignoring cycles, comments and unrelated HTML', async () => {
    const mount = (src: string) => `<div id="host" data-composition-id="intro" data-composition-src="${src}"></div>`;
    const child = (src: string) => '<template>' + scene.replace('<div ', '<div data-no-timeline ')
      .replace('</div>', mount(src) + '</div>') + '</template>';
    const files = {
      'index.html': still.replace('</div>', mount('scenes/a.html') + '<!--' + mount('old.html') + '--></div>'),
      'scenes/a.html': child('../partials/b.html'),
      'partials/b.html': child('../scenes/a.html'),
      'unused.html': '<img src="gone.png">',
    };
    const full = await lintProjectInMemory(snapshot(files));
    assert.deepEqual(full.results.map(r => r.file), ['index.html', 'scenes/a.html', 'partials/b.html']);
    assert.equal(full.errorCount, 0, JSON.stringify(full.diagnostics));
    assert.equal((await verification(files)({ compositionPath: 'partials/b.html' })).ok, true);
  });

  it('skips root rules on snippets without dropping missing assets from scoped diagnostics', async () => {
    const compositionPath = 'compositions/fragment.html';
    const verify = verification({ 'index.html': still, [compositionPath]: '<img src="missing.png">' });
    for (const params of [{}, { compositionPath }]) {
      const result = await verify(params);
      assert.ok(Array.isArray(result.diagnostics));
      assert.deepEqual(result.diagnostics.filter(d => d.file === compositionPath).map(d => d.code), ['missing_local_asset']);
    }
  });

  it('reports sub-composition-only errors identically with or without a path', async () => {
    const compositionPath = 'compositions/child.html';
    const verify = verification({
      'index.html': still,
      [compositionPath]: '<template><style>.frame { color: red }</style>' +
        scene.replace('<div ', '<div class="frame" data-no-timeline ') + '</template>',
    });
    const full = await verify();
    const scoped = await verify({ compositionPath });
    for (const result of [full, scoped]) {
      assert.equal(result.ok, false);
      assert.ok(Array.isArray(result.diagnostics));
      assert.ok(result.diagnostics.some(d => d.code === 'subcomposition_root_styled_by_class' && d.file === compositionPath));
    }
    assert.ok(Array.isArray(full.diagnostics));
    assert.deepEqual(scoped.diagnostics, full.diagnostics.filter(d => d.file === compositionPath));
  });

  it('attributes broken mounts to each containing composition, including unmounted files', async () => {
    const child = 'compositions/child.html';
    const orphan = 'compositions/orphan.html';
    const broken = '<template>' + scene.replace('</div>', '<div data-composition-src="missing.html"></div></div>') + '</template>';
    const files = {
      'index.html': still.replace('</div>', `<div id="host" data-composition-id="intro" data-composition-src="${child}"></div></div>`),
      [child]: broken,
      [orphan]: broken,
    };
    const verify = verification(files);
    const full = await verify();
    assert.equal(full.ok, false);
    assert.equal(full.blocksRender, true);
    assert.ok(Array.isArray(full.diagnostics));
    const errors = full.diagnostics.filter(d => d.code === 'missing_or_empty_sub_composition');
    assert.deepEqual(errors.map(d => d.file).sort(), [child, orphan]);
    assert.equal((await verify({ compositionPath: 'index.html' })).ok, true);
    for (const compositionPath of [child, orphan]) {
      const scoped = await verify({ compositionPath });
      assert.equal(scoped.blocksRender, true);
      assert.ok(Array.isArray(scoped.diagnostics));
      assert.deepEqual(scoped.diagnostics.filter(d => d.code === 'missing_or_empty_sub_composition'),
        errors.filter(d => d.file === compositionPath));
    }
  });

  it('detects a version saved while the worker is reading the snapshot', async t => {
    const virtual = snapshot({ 'index.html': still });
    let current = head;
    t.mock.method(virtual, 'readText', () => {
      current = { ...head, currentVersionId: 'edited' };
      return still;
    });
    const ports = createMcpDomainPorts({
      workspace: { getProject: async () => current },
      files: { loadVirtualProject: async () => virtual },
    } as unknown as Parameters<typeof createMcpDomainPorts>[0]);
    assert.ok(ports.projects?.lintProject);
    await assert.rejects(ports.projects.lintProject(auth, { projectId }), { code: 'VERSION_CONFLICT' });
  });

  it('rejects changed revisions, version-only changes and mismatched snapshot bytes', async () => {
    const files = { 'index.html': still };
    const other = 'b'.repeat(64);
    for (const verify of [
      verification(files, { ...head, revision: other }),
      verification(files, { ...head, currentVersionId: 'v2' }),
      verification(files, head, other),
    ]) {
      await assert.rejects(verify(), { code: 'VERSION_CONFLICT', status: 409 });
    }
  });

  it('preserves info pagination, element metadata and file guards', async () => {
    const result = await verification({ 'index.html': scene })({ offset: 0, limit: 1 }, 'info');
    assert.deepEqual(result, {
      studio: 'motion', projectId, verifier: 'info', ok: true, ...head, fileVersion: 'file-v1',
      ...await inspectComposition(scene, 'index.html', 0, 1),
    });
  });
});
