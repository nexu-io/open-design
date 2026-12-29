import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const root = path.join(import.meta.dirname, '..', 'templates', 'games', 'catch-goose-3d');

async function moduleGraph(entry: string): Promise<string[]> {
  const seen = new Set<string>();
  const visit = async (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = await readFile(path.join(root, file), 'utf8');
    for (const match of source.matchAll(/^\s*import\s[^'"]*['"](\.{1,2}\/[^'"]+)['"]/gm)) {
      await visit(path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1])));
    }
  };
  await visit(entry);
  return [...seen];
}

// OPEND-6119: the first open waited on each level of the static import graph in turn.
test('Catch the Goose 3D preloads its whole startup module graph and backdrop', async () => {
  const html = await readFile(path.join(root, 'index.html'), 'utf8');
  const preloaded = new Set([...html.matchAll(/<link rel="modulepreload" href="\.\/([^"]+)">/g)].map(match => match[1]));
  const graph = await moduleGraph('src/main.js');
  assert.ok(graph.includes('vendor/three.module.min.js'));
  assert.deepEqual(graph.filter(file => !preloaded.has(file)), []);
  assert.deepEqual([...preloaded].filter(file => !graph.includes(file)), []);
  assert.match(html, /<link rel="preload" as="image" href="\.\/assets\/bg\.jpg" crossorigin="anonymous">/);
  assert.ok(html.indexOf('rel="modulepreload"') < html.indexOf('<script type="module"'));
});

test('Catch the Goose 3D provenance matches the entry page', async () => {
  const provenance = JSON.parse(await readFile(path.join(root, 'provenance.json'), 'utf8')) as { files: { path: string; sha256: string }[] };
  const entry = provenance.files.find(file => file.path === 'index.html');
  assert.equal(entry?.sha256, createHash('sha256').update(await readFile(path.join(root, 'index.html'))).digest('hex'));
});
