import assert from 'node:assert/strict';
import { it } from 'node:test';
import { isTextProjectPath } from '../../shared/project-validation.ts';
import { getBuiltinTemplateSource } from '../../src/services/builtin-template-source.ts';
import { lintProjectInMemory } from '../../src/studio/engine/lint-project.ts';
import { InMemoryVirtualProject } from '../../src/studio/virtual-project-store.ts';

async function welcome() {
  const template = await getBuiltinTemplateSource('openmotion-welcome');
  assert.ok(template);
  const files = template.files.filter(f => f.isProjectFile).map(f => ({
    ...f, isText: isTextProjectPath(f.path), blobScope: 'catalog' as const, updatedAt: new Date(0),
  }));
  const text = new Map(files.filter(f => f.isText).map(f => [f.path, f.bytes!.toString('utf8')]));
  // Keep the original catalog metadata even when replacing the text.
  const lint = () => lintProjectInMemory(new InMemoryVirtualProject({
    projectId: 'sample', projectName: 'Sample', revision: template.catalogVersion, files, textContents: text,
  }));
  return { text, lint };
}

it('keeps the Welcome HTML and composition checks without parsing unchanged vendor distributions', async t => {
  const { text, lint } = await welcome();
  const three = text.get('assets/three.min.js')!;
  const gsap = text.get('assets/gsap.min.js')!;
  assert.ok(three && gsap);
  const start = performance.now();
  const sample = await lint();
  const elapsed = performance.now() - start;
  assert.equal(sample.results.length, 8);
  assert.deepEqual(sample.findings, []);
  assert.equal(sample.blocksRender, false);

  // Whitespace preserves library behavior but invalidates both pinned digests.
  text.set('assets/three.min.js', three + '\n');
  text.set('assets/gsap.min.js', gsap + '\n');
  const fullStart = performance.now();
  const full = await lint();
  t.diagnostic(`Welcome pinned ${elapsed.toFixed(1)} ms, fully parsed ${(performance.now() - fullStart).toFixed(1)} ms`);
  assert.deepEqual(full.findings.map(f => f.code).sort(), [
    'non_deterministic_code', 'requestanimationframe_in_composition',
  ]);
  assert.ok(full.findings.every(f => f.snippet?.includes('Three.js')));
  assert.deepEqual(full.results.map(r => r.contentHash), sample.results.map(r => r.contentHash));
});

it('still lints authored scripts of the same name and size, inline code, HTML and linked styles', async () => {
  const { text, lint } = await welcome();
  for (const path of ['assets/three.min.js', 'assets/gsap.min.js']) {
    const original = text.get(path)!;
    text.set(path, 'Date.now();'.padEnd(Buffer.byteLength(original)));
    const result = await lint();
    assert.ok(result.findings.some(f => f.file === path && f.code === 'non_deterministic_code'));
    assert.equal(result.blocksRender, true);
    text.set(path, original);
  }
  text.set('index.html', text.get('index.html')!.replace('</head>',
    '<script>Math.random()</script><link rel="stylesheet" href="custom.css"></head>'
  ).replace('</body>', '<img src="missing.png"></body>'));
  text.set('custom.css', 'body { background: url(missing-bg.png); }');
  const { findings } = await lint();
  assert.ok(findings.some(f => f.code === 'non_deterministic_code' && f.file === 'index.html'));
  assert.ok(findings.some(f => f.code === 'missing_local_asset' && f.message.includes('missing.png')));
  assert.ok(findings.some(f => f.code === 'missing_stylesheet_asset' && f.file === 'custom.css'));
  text.set('assets/three.min.js', '');
  text.set('assets/gsap.min.js', '');
  assert.deepEqual(findings, (await lint()).findings);
});
