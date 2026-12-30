import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { buildBlankProjectFiles } from '../../src/services/workspace-service.ts';
import { bundledGsap, hydrateMissingProjectGsap, needsProjectGsap } from '../../src/services/project-gsap.ts';

it('degrades only for a missing GSAP distribution and retries after recovery', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'missing-gsap-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'gsap.min.js');
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier !== 'gsap/dist/gsap.min.js') return next(specifier, context);
      return { url: pathToFileURL(file).href, shortCircuit: true };
    },
  });
  const warn = t.mock.method(console, 'warn', () => {});
  try {
    assert.deepEqual(buildBlankProjectFiles('Video').map(f => f.path),
      ['index.html', 'hyperframes.json', 'motion-project.json', 'motion-assets.json']);
    assert.equal(warn.mock.callCount(), 1);
    await writeFile(path.join(root, 'index.html'), '<script src="assets/gsap.min.js"></script>');
    await hydrateMissingProjectGsap(root, [{ path: 'index.html' }]);
    await assert.rejects(readFile(path.join(root, 'assets/gsap.min.js')), { code: 'ENOENT' });
    assert.equal(warn.mock.callCount(), 1);
    await mkdir(file);
    assert.throws(() => bundledGsap(), { code: 'EISDIR' });
    await rm(file, { recursive: true });
    await writeFile(file, 'recovered');
    assert.equal(bundledGsap(), 'recovered');
  } finally {
    hooks.deregister();
  }
});

it('skips full GSAP parsing for comments and text but keeps authored script forms', async () => {
  const files = [{ path: 'index.html' }];
  const asset = 'assets/gsap.min.js';
  let scans = 0;
  const scan = () => { scans++; return []; };
  for (const html of [
    '<p class="txt">hello</p>'.repeat(1000) + '<!-- ' + asset + ' -->',
    '<!-- <script src="' + asset + '"></script> -->',
    '<script src="other.js"></script><p>' + asset + '</p>',
    '<script>const body = "' + asset + '"</script>',
    '<script data-src="' + asset + '"></script>',
  ]) {
    await needsProjectGsap(files, async () => html, scan);
  }
  assert.equal(scans, 0);
  const scripts = [
    '<ScRiPt title="a > b" SRC = \' ./assets/gsap.min.js \'></script>',
    '<script async\nsrc=assets/gsap.min.js></script>',
    '<script>const marker = "<!--";</script><script src="/assets/gsap.min.js"></script>',
    '<style>/* <!-- */</style><script src="assets/gsap.min.js"></script>',
    '<textarea><script></textarea><script src="assets/gsap.min.js"></script>',
    '<div title="<!--"></div><script src="assets/gsap.min.js"></script>',
    '<h1 title="<script>"></h1><script src="assets/gsap.min.js"></script>',
  ];
  for (const html of scripts) {
    assert.equal(await needsProjectGsap(files, async () => html), true);
    await needsProjectGsap(files, async () => html, scan);
  }
  assert.equal(scans, scripts.length);
});
