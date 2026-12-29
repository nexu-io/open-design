import assert from 'node:assert/strict';
import test from 'node:test';
import { selectFeaturedCatalogTemplates } from '../web/src/components/home/templateHelpers.ts';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('OPEND-8875: selectFeaturedCatalogTemplates keeps official built-in templates searchable alongside Prism catalog while excluding legacy repository fallbacks', () => {
  const mixed = [
    { id: 'tpl-short-drama-9x16', source: 'builtin', builtin: true, name: '霓虹雨夜 · 9:16 都市悬疑短剧模板' },
    { id: 'tpl-comic-changan-16x9', source: 'builtin', builtin: true, name: '赛博长安 · 16:9 国风赛博漫剧模板' },
    { id: 'prism-tokyo-synchro', source: 'prism', builtin: false, name: 'Tokyo Synchro' },
    { id: 'tpl-short-drama-9x16', source: 'prism', builtin: false, name: 'Prism Override Neon Rain' },
    { id: 'legacy-repo-1', source: 'repository', builtin: false, name: 'Legacy Repo' },
  ];

  const selected = selectFeaturedCatalogTemplates(mixed);
  assert.equal(selected.mode, 'catalog');
  if (selected.mode === 'catalog') {
    // Prism templates come first; non-overridden built-in templates are preserved; legacy repo excluded.
    assert.deepEqual(
      selected.items.map((t) => `${t.source}:${t.id}`),
      [
        'prism:prism-tokyo-synchro',
        'prism:tpl-short-drama-9x16',
        'builtin:tpl-comic-changan-16x9',
      ],
    );
  }

  // Offline / pre-load fallback returns repository extras without entering Prism catalog mode.
  const offline = selectFeaturedCatalogTemplates([
    { id: 'tpl-short-drama-9x16', source: 'builtin', builtin: true },
    { id: 'repo-only-1', source: 'repository', builtin: false },
  ]);
  assert.equal(offline.mode, 'fallback');
  if (offline.mode === 'fallback') {
    assert.deepEqual(offline.repoExtra.map((t) => t.id), ['repo-only-1']);
  }
});

test('OPEND-8875: featuredCases fallback copy and built-in workflow templates contain zero stale H3 / MAGI-2 / Gemini TTS defaults', async () => {
  const featuredCasesSrc = await readFile(
    path.join(REPO_ROOT, 'packages/opentv-studio/web/src/data/featuredCases.ts'),
    'utf8',
  );
  assert.doesNotMatch(featuredCasesSrc, /H3 推镜|H3 \/ MAGI-2|H3 vs HappyWan|minimax\/h3|sand-ai\/magi-2|gemini-2\.5-flash-tts/);
});
