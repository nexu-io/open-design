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
        if (forbiddenPrefixes.some((prefix) => resolved === prefix.replace(/\/$/, '') || resolved.startsWith(prefix))) {
          violations.push(`${relFile} -> ${resolved}`);
        }
      }
    }
  }
  return violations;
}

test('opengame backend & studio never import services/workflow-apps-api, packages/workflow-apps-web, or packages/cloud-amr-kit', async () => {
  const violations = await findViolations(['src', 'gateway', 'studio/src'], [
    'services/workflow-apps-api/',
    'packages/workflow-apps-web/',
    'packages/cloud-amr-kit/',
  ]);
  assert.deepEqual(violations, []);
});

test('services/workflow-apps-api never imports opengame src/, gateway/, studio/, or packages/workflow-apps-web', async () => {
  const violations = await findViolations(['services/workflow-apps-api/src'], [
    'src/',
    'gateway/',
    'studio/',
    'packages/workflow-apps-web/',
  ]);
  assert.deepEqual(violations, []);
});

test('packages/workflow-apps-web never imports studio/, src/, gateway/, or services/workflow-apps-api', async () => {
  const violations = await findViolations(['packages/workflow-apps-web/src'], [
    'studio/',
    'src/',
    'gateway/',
    'services/workflow-apps-api/',
  ]);
  assert.deepEqual(violations, []);
});

test('packages/workflow-apps-contracts and packages/cloud-amr-kit stay strictly decoupled from host and service runtimes', async () => {
  const violations = await findViolations(
    ['packages/workflow-apps-contracts/src', 'packages/cloud-amr-kit/src'],
    ['src/', 'gateway/', 'studio/', 'services/'],
  );
  assert.deepEqual(violations, []);
});

test('deploy/Dockerfile.workflow-apps builds web+api, ships FFmpeg + fontconfig + Noto CJK, and runs non-root', async () => {
  const dockerfile = await readFile(path.join(repoRoot, 'deploy/Dockerfile.workflow-apps'), 'utf8');
  assert.match(dockerfile, /AS web-build/);
  assert.match(dockerfile, /AS api-build/);
  assert.match(dockerfile, /\bffmpeg\b/);
  assert.match(dockerfile, /\bfontconfig\b/);
  assert.match(dockerfile, /\bfonts-noto-cjk\b/);
  assert.match(dockerfile, /fc-cache -f/);
  assert.match(dockerfile, /USER 1000:1000/);
  assert.doesNotMatch(dockerfile, /COPY\s+(?:src|gateway|studio)\//);
});
