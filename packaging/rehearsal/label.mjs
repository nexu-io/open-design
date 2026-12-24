import { displayName } from '../../apps/desktop/src/next-identity.ts';
// Relabel only the staged entry, before sealing the bundle.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const file = join('out/rehearsal/installer/payload', process.platform === 'darwin'
  ? displayName + '.app/Contents/Resources' : 'resources', 'app/internal.mjs');
const entry = readFileSync(file, 'utf8');
const updated = entry.replace(/const notice = process\.platform[^;]+;/,
  "const notice = '测试版 · Signing rehearsal';");
if (updated === entry || updated.includes('未签名')) throw Error('Unexpected beta label');
writeFileSync(file, updated);
