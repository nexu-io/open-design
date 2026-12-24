// Relabel only the staged entry, before sealing the bundle.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const file = join('out/rehearsal/installer/payload', process.platform === 'darwin'
  ? 'Open Design Beta.app/Contents/Resources' : 'resources', 'app/internal.mjs');
const entry = readFileSync(file, 'utf8');
const updated = entry.replace(/const title = process\.platform[^;]+;/,
  "const title = 'Open Design Beta · 测试版 · Signing rehearsal';");
if (updated === entry || updated.includes('未签名')) throw Error('Unexpected beta label');
writeFileSync(file, updated);
