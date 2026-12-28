import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { build } from 'vite';
import account from './mappings.ts';
import billing from '../billing/mappings.ts';

test('all static and lazy account and billing imports use only the mounted adapters', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'game-account-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = join(dir, 'entry.ts');
  const root = resolve(import.meta.dirname, '../../..');
  const mappings = [...account, ...billing];
  const originals = mappings.map(mapping => resolve(root, '../..', mapping.from));
  for (const lazy of [false, true]) {
    const sources = originals.map((file, i) => lazy
      ? 'export const load' + i + ' = () => import(' + JSON.stringify(file) + ');'
      : 'export * as source' + i + ' from ' + JSON.stringify(file) + ';');
    writeFileSync(entry, sources.join('\n'));
    const [result] = await build({
      root, logLevel: 'silent', build: { lib: { entry, formats: ['es'] }, write: false },
    });
    const modules = result.output.flatMap(chunk => Object.keys(chunk.modules ?? {}));
    for (const file of originals) assert.ok(!modules.includes(file), file);
    for (const [folder, group] of [['account', account], ['billing', billing]]) {
      for (const { to } of group) assert.ok(modules.includes(resolve(root, 'src/host', folder, to)), to);
    }
    for (const { code } of result.output) {
      if (code) assert.doesNotMatch(code, /\b(?:localStorage|sessionStorage|indexedDB)\b|\/auth\/login|motion:account-changed/);
    }
  }
});
