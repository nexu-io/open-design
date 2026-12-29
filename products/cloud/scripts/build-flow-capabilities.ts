import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { resolveFullAppCommit } from '../shared/build-info.ts';
import { studioManifest } from '../src/entrypoints/flow-capabilities.ts';

// Container builds can pass the release commit even when Git metadata is excluded.
const root = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(root, '../..');
const release = process.argv[2]?.trim() || resolveFullAppCommit() ||
  (path.relative(repoRoot, root) === path.join('products', 'cloud') && resolveFullAppCommit({ rootDir: repoRoot }));
const output = new URL('../studio/build/flow-capabilities.json', import.meta.url);
if (release) {
  writeFileSync(output, JSON.stringify(studioManifest(release)) + '\n');
} else {
  // Local container contexts can omit Git refs. Never serve a stale or invented release.
  rmSync(output, { force: true });
  console.warn('Studio release unavailable. Flow discovery will return HTTP 503.');
}
