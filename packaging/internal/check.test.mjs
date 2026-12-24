import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
