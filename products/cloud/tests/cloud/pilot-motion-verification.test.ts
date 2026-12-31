import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { inspectComposition } from '../../packages/edit-core/inspect.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { createMcpDomainPorts } from '../../src/entrypoints/api.ts';
import { preparePilotMotionOperation } from '../../src/mcp/pilot-motion-kernel.ts';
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

function verification(textContents: Record<string, string>, current = head, revision = head.revision) {
  const files = Object.entries(textContents).map(([path, content]) => ({
    path, blobScope: 'workspace' as const, sha256: createHash('sha256').update(content).digest('hex'),
    sizeBytes: Buffer.byteLength(content), mimeType: 'text/plain', isText: true, updatedAt: new Date(0),
  }));
  const virtual = new InMemoryVirtualProject({ projectId, projectName: 'Test', revision, files, textContents });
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
