import { scan, scanTree } from './public-scan.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkAddition } from './check.mjs';

test('rejects PE, ELF, Mach-O and universal binaries disguised as JS', t => {
  const dir = mkdtempSync(join(tmpdir(), 'native-check-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'preload.js');
  writeFileSync(file, 'export {}');
  checkAddition(dir);
  for (const magic of ['4d5a', '7f454c46', 'feedface', 'feedfacf', 'cefaedfe',
    'cffaedfe', 'cafebabe', 'bebafeca', 'cafebabf', 'bfbafeca']) {
    writeFileSync(file, Buffer.from(magic, 'hex'));
    assert.throws(() => checkAddition(dir), /Unexpected native binary/);
  }
});


test('public output gate blocks private hosts, credentials and test identities without echoing them', t => {
  const dir = mkdtempSync(join(tmpdir(), 'public-scan-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'build.log');
  for (const encoding of ['utf8', 'utf16le']) {
    writeFileSync(file, 'https://preview.' + ['power', 'former'].join('') + '.net/', encoding);
    assert.throws(() => scanTree(dir), { message: 'Public output blocked: domain' });
  }
  for (const sample of ['10.30.1.2', '172.31.0.2', '192.168.0.4', 'fd12:3456::1',
    'test.runner@example.invalid', 'api_key="synthetic-value"', 'ghp_' + 'a'.repeat(30)]) {
    assert.throws(() => scan(sample), /Public output blocked/);
  }
  scan('Open Design internal test / unsigned');
});

test('canonicalizes aliased temp roots without permitting escapes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'links-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const root = join(dir, 'real');
  const alias = join(dir, 'alias');
  mkdirSync(root);
  mkdirSync(join(root, 'nested'));
  mkdirSync(join(root, 'nested', 'target'));
  symlinkSync(root, alias, 'junction');
  symlinkSync(join(root, 'nested', 'target'), join(root, 'nested', 'inside'), 'junction');
  scanTree(join(alias, 'nested'));
  symlinkSync(dir, join(root, 'nested', 'outside'), 'junction');
  assert.throws(() => scanTree(join(alias, 'nested')), /External link/);
});

test('only identical runtime address matches at the pinned path pass', t => {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'runtime');
  const baseline = { runtime: null };
  writeFileSync(file, '192.168.0.0/16');
  scanTree(dir, baseline);
  scanTree(dir, baseline);
  writeFileSync(file, '192.168.0.1');
  assert.throws(() => scanTree(dir, baseline), /Changed runtime address list/);
  writeFileSync(file, '192.168.0.0/16');
  writeFileSync(join(dir, 'extra'), '192.168.0.0/16');
  assert.throws(() => scanTree(dir, baseline), /blocked: address/);
});
