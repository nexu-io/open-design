import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const IMPORT_SPECIFIER_RE = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

async function listSourceFiles(relDir: string): Promise<string[]> {
  const absDir = path.join(repoRoot, relDir);
  const out: string[] = [];
  async function walk(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'build') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (/\.(ts|tsx|mjs|js)$/.test(entry.name)) out.push(full);
    }
  }
  await walk(absDir);
  return out;
}

async function findViolations(sourceDirs: string[], forbiddenPrefixes: string[]): Promise<string[]> {
  const violations: string[] = [];
  for (const dir of sourceDirs) {
    for (const file of await listSourceFiles(dir)) {
      const content = await readFile(file, 'utf8');
      const relFile = path.relative(repoRoot, file).replace(/\\/g, '/');
      for (const match of content.matchAll(IMPORT_SPECIFIER_RE)) {
        const spec = match[1] || match[2];
        if (!spec || !spec.startsWith('.')) continue;
        const resolved = path.relative(repoRoot, path.resolve(path.dirname(file), spec)).replace(/\\/g, '/');
        if (forbiddenPrefixes.some(prefix => resolved === prefix.replace(/\/$/, '') || resolved.startsWith(prefix))) {
          violations.push(`${relFile} -> ${resolved}`);
        }
      }
    }
  }
  return violations;
}

test('opengame backend (src/, gateway/) never imports services/opentv-api or packages/opentv-studio', async () => {
  const violations = await findViolations(['src', 'gateway'], [
    'services/opentv-api/',
    'packages/opentv-studio/',
    'packages/opentv-shared/',
  ]);
  assert.deepEqual(violations, []);
});

test('services/opentv-api never imports opengame src/, gateway/, studio/, or packages/opentv-studio', async () => {
  const violations = await findViolations(['services/opentv-api/server'], [
    'src/',
    'gateway/',
    'studio/',
    'packages/opentv-studio/',
  ]);
  assert.deepEqual(violations, []);
});

test('packages/opentv-studio never imports studio/, src/, gateway/, or services/opentv-api', async () => {
  const violations = await findViolations(['packages/opentv-studio/web/src'], [
    'studio/',
    'src/',
    'gateway/',
    'services/opentv-api/',
  ]);
  assert.deepEqual(violations, []);
});
