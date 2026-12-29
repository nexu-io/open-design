import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseHTMLContent, parsesAsScript } from '@hyperframes/core/compiler';
import { createScriptMerger } from '../../src/studio/engine/preview-scripts.ts';
import { isPreviewDataScript, MAX_PREVIEW_SCRIPT_PARSE_BYTES } from '../../src/studio/engine/preview-html-sources.ts';

const pad = (source: string, bytes: number) => '/*' + 'x'.repeat(bytes - Buffer.byteLength(source) - 4) + '*/' + source;
const limit = MAX_PREVIEW_SCRIPT_PARSE_BYTES;

for (const declaration of ['function work(){using f=null;}', 'async function work(){await using f=null;}']) {
  it(`preserves hoisting across the page and group boundaries for ${declaration}`, async () => {
    const first = 'window.out=nextFrame();';
    const last = 'function nextFrame(){return 42} ' + declaration + ';';
    const run = async (bytes: number, merge = createScriptMerger()) => {
      const chunks = [pad(first, bytes - last.length - 1), last];
      const joined = chunks.join('\n');
      assert.ok(parsesAsScript(joined));
      assert.ok(await merge(chunks) === joined);
    };
    for (const size of [limit - 1, limit, limit + 1]) await run(size);
    const merge = createScriptMerger();
    await merge([pad('var scene=1;', limit)]);
    for (const size of [256 * 1024, 256 * 1024 + 1, 1024 * 1024, limit]) await run(size, merge);
  });
}

it('rejects classic script early errors without running the source', async () => {
  const merge = createScriptMerger();
  await merge([pad('var scene=1;', limit)]);
  for (const source of ['let x;let x;', 'function f(){let x;let x;}', 'return;', 'const x=;', 'new.target;', 'throw new Error();']) {
    const joined = pad(source, 256 * 1024 + 1);
    assert.equal(Boolean(await merge([joined])), parsesAsScript(joined));
  }
});

it('excludes leading comments from the static metadata parse budget', () => {
  for (const size of [limit - 1, limit, limit + 1]) {
    const source = pad('window.__label="ok";', size);
    const script = parseHTMLContent('<html><body><script>' + source + '</script></body></html>').querySelector('script')!;
    assert.ok(isPreviewDataScript(script));
  }
});

it('reports a timed-out compiler instead of silently splitting a valid script', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const result = createScriptMerger()([pad('window.out=nextFrame();', limit), 'function nextFrame(){return 42};']);
  t.mock.timers.tick(10_000);
  await assert.rejects(result, /compilation timed out/);
});

it('hashes original scene and shared script bytes while keeping large bodies out of HTML passes', async () => {
  const { compactScriptBodies } = await import('../../src/studio/engine/preview-script-bodies.ts');
  const { addScenePartsManifest } = await import('@hyperframes/core/compiler');
  const ignore = 'meta[name="version"]';
  const main = pad('window.shared=1;', limit);
  const scene = pad('window.scene={motionPath:{}};', 8192);
  const html = '<html><head><meta name="version" content="a"><style data-hf-scene-fonts>p{}</style></head>' +
    '<body><script>' + main + '</script><section data-hf-scene="a">Title</section>' +
    '<script data-hf-scene="a">' + scene + '</script><script data-hf-scene="b">' + scene + '</script></body></html>';
  const doc = parseHTMLContent(html);
  const original = doc.toString();
  const scripts = compactScriptBodies(doc, '/');
  const shell = scripts.manifest(doc.toString(), ignore);
  assert.ok(shell.length < 4096);
  assert.ok(scripts.some(source => source.includes('motionPath:')));
  assert.ok(scripts.restore(shell) === addScenePartsManifest(original, [ignore]));
  // The shell is tiny, but restoring repeated occurrences exceeds the output budget.
  assert.throws(() => scripts.restore(shell.repeat(48)), { status: 413 });
});

it('compacts large inline JSON and counts every restored occurrence against the output limit', async () => {
  const { compactScriptBodies } = await import('../../src/studio/engine/preview-script-bodies.ts');
  const data = JSON.stringify({ title: String.fromCodePoint(0x661f), value: 'x'.repeat(limit) });
  const doc = parseHTMLContent('<script type="application/json">' + data + '</script>');
  const original = doc.toString();
  const scripts = compactScriptBodies(doc, '/preview/');
  const shell = doc.toString();
  assert.ok(shell.length < 4096);
  assert.ok(scripts.restore(shell) === original);
  assert.throws(() => scripts.restore(shell.repeat(48)), { status: 413 });
});

it('checks UTF-8 output size even without a compacted body', async () => {
  const { compactScriptBodies } = await import('../../src/studio/engine/preview-script-bodies.ts');
  const scripts = compactScriptBodies(parseHTMLContent('<script type="application/json">{}</script>'), '/');
  const { MAX_PREVIEW_SOURCE_BYTES } = await import('../../src/studio/engine/preview-sources.ts');
  const oversized = String.fromCodePoint(0x661f).repeat(MAX_PREVIEW_SOURCE_BYTES / 3 + 1);
  assert.throws(() => scripts.restore(oversized), { status: 413 });
});
