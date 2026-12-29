/**
 * Directory-level physical boundary & import hard gates for the Single-Repo Dual-Service
 * architecture (`opengame-api` + `opendesign-api`).
 *
 * Enforced rules:
 * 1. `src/**`, `gateway/**` MUST NOT import `services/opendesign-api/**`.
 * 2. `services/opendesign-api/**` MUST NOT import `src/**`, `gateway/**`, `studio/**`.
 * 3. `packages/opendesign-studio/**` MUST NOT import `studio/**`, `src/**`, `gateway/**`, `services/**`.
 * 4. `packages/opendesign-contracts/**` MUST contain pure TypeScript types only (zero runtime values,
 *    zero DB/ORM imports).
 * 5. Online `services/opendesign-api/src/{server,app,runtime}.ts` MUST NOT import the offline
 *    legacy migration script (`scripts/migrate-legacy-design-projects`).
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SOURCE_EXT_RE = /\.(?:[cm]?[jt]sx?)$/;
const IMPORT_SPECIFIER_RE =
  /(?:^|[\s;])(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;

async function collectSourceFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'build') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectSourceFiles(full)));
    } else if (entry.isFile() && SOURCE_EXT_RE.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

function extractSpecifiers(code: string): string[] {
  // Strip single-line and multi-line comments so doc comments never produce false positives.
  const withoutComments = code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
  const results: string[] = [];
  IMPORT_SPECIFIER_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IMPORT_SPECIFIER_RE.exec(withoutComments)) !== null) {
    const spec = match[1] ?? match[2] ?? match[3];
    if (spec) results.push(spec);
  }
  return results;
}

function resolveImportTarget(fromFile: string, specifier: string, rootDir: string): string | null {
  if (specifier.startsWith('.')) {
    const resolved = path.resolve(path.dirname(fromFile), specifier);
    return path.relative(rootDir, resolved).split(path.sep).join('/');
  }
  if (specifier.startsWith('@/')) {
    const relFrom = path.relative(rootDir, fromFile).split(path.sep).join('/');
    if (relFrom.startsWith('packages/opendesign-share-web/')) {
      return `packages/opendesign-share-web/src/${specifier.slice(2)}`;
    }
    return `studio/src/${specifier.slice(2)}`;
  }
  return null;
}

export async function checkServiceBoundaries(rootDir = ROOT): Promise<void> {
  const violations: string[] = [];

  const checkZone = async (
    zoneDirs: string[],
    forbiddenPrefixes: string[],
    label: string,
  ) => {
    for (const relDir of zoneDirs) {
      const files = await collectSourceFiles(path.join(rootDir, relDir));
      for (const file of files) {
        const relFile = path.relative(rootDir, file).split(path.sep).join('/');
        const code = await readFile(file, 'utf8');
        for (const spec of extractSpecifiers(code)) {
          const target = resolveImportTarget(file, spec, rootDir);
          if (!target) continue;
          for (const prefix of forbiddenPrefixes) {
            if (target === prefix || target.startsWith(`${prefix}/`)) {
              violations.push(`[${label}] ${relFile} illegally imports ${spec} (resolves to ${target})`);
            }
          }
        }
      }
    }
  };

  // Rule 1: opengame backend (`src/`, `gateway/`) MUST NOT import `services/opendesign-api/`.
  await checkZone(['src', 'gateway'], ['services/opendesign-api'], 'opengame->opendesign-api');

  // Rule 2: `services/opendesign-api/` MUST NOT import `src/`, `gateway/`, `studio/`.
  await checkZone(['services/opendesign-api/src'], ['src', 'gateway', 'studio'], 'opendesign-api->opengame');

  // Rule 3: `packages/opendesign-studio/` and `packages/opendesign-share-web/` MUST NOT import `studio/`, `src/`, `gateway/`, `services/`.
  await checkZone(
    ['packages/opendesign-studio/src', 'packages/opendesign-share-web/src'],
    ['studio', 'src', 'gateway', 'services'],
    'opendesign-studio->host',
  );

  // Rule 4: `packages/opendesign-contracts/` MUST contain pure types only (no runtime statements, no DB/ORM imports).
  const contractFiles = await collectSourceFiles(path.join(rootDir, 'packages/opendesign-contracts/src'));
  for (const file of contractFiles) {
    const relFile = path.relative(rootDir, file).split(path.sep).join('/');
    const code = await readFile(file, 'utf8');
    const withoutComments = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    if (/\b(?:export\s+)?(?:function|class|const|let|var|enum)\b/.test(withoutComments)) {
      violations.push(`[contracts-pure-types] ${relFile} contains runtime value declarations`);
    }
    for (const spec of extractSpecifiers(code)) {
      if (!spec.startsWith('.')) {
        violations.push(`[contracts-pure-types] ${relFile} imports external package "${spec}"`);
      }
    }
  }

  // Rule 5: Online `opendesign-api` runtime entrypoints MUST NOT import offline legacy migration script.
  for (const entry of ['server.ts', 'app.ts', 'runtime.ts']) {
    const file = path.join(rootDir, 'services/opendesign-api/src', entry);
    if (!existsSync(file)) continue;
    const code = await readFile(file, 'utf8');
    for (const spec of extractSpecifiers(code)) {
      if (spec.includes('migrate-legacy-design-projects')) {
        violations.push(`[no-runtime-backfill] services/opendesign-api/src/${entry} must not import ${spec}`);
      }
    }
  }

  assert.equal(
    violations.length,
    0,
    `Service boundary hard gate failed (${violations.length} violation(s)):\n${violations.join('\n')}`,
  );
}
