import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STUDIO_RELATED_PREFIXES = [
  'studio/',
  'shared/',
  'packages/',
  'tracking/',
  'mcp-ui/',
];

const JS_TS_EXT_RE = /\.(?:[cm]?[jt]sx?|json)$/;
const STUDIO_BROWSER_TEST_RE = /\.browser\.test\.[cm]?[jt]sx?$/;
const STUDIO_TEST_RE = /^studio\/src\/(?!.*\.browser\.test\.).+\.test\.[cm]?[jt]sx?$/;
const MAX_RELATED_FILES = 80;

function listDirTests(repoRoot, relDir) {
  const absDir = path.join(repoRoot, relDir);
  if (!existsSync(absDir) || !statSync(absDir).isDirectory()) return [];
  const results = [];
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    const rel = path.posix.join(relDir, entry.name);
    if (entry.isFile() && STUDIO_TEST_RE.test(rel)) {
      results.push(rel.slice('studio/'.length));
    }
  }
  return results.sort();
}

function listTreeTests(repoRoot, relDir) {
  const absDir = path.join(repoRoot, relDir);
  if (!existsSync(absDir) || !statSync(absDir).isDirectory()) return [];
  const results = [];
  const walk = current => {
    for (const entry of readdirSync(path.join(repoRoot, current), { withFileTypes: true })) {
      const rel = path.posix.join(current, entry.name);
      if (entry.isDirectory()) walk(rel);
      else if (entry.isFile() && STUDIO_TEST_RE.test(rel)) {
        results.push(rel.slice('studio/'.length));
      }
    }
  };
  walk(relDir);
  return results.sort();
}

export function planStudioTestRun(changedFiles, repoRoot) {
  const normalized = [...new Set(changedFiles.map(f => f.replaceAll('\\', '/')).filter(Boolean))];
  const relatedTargets = [];
  const directTests = new Set();

  for (const file of normalized) {
    if (!STUDIO_RELATED_PREFIXES.some(prefix => file.startsWith(prefix))) continue;

    if (file.startsWith('studio/src/i18n/')) {
      for (const testFile of listTreeTests(repoRoot, 'studio/src/i18n')) {
        directTests.add(testFile);
      }
    }

    const abs = path.join(repoRoot, file);
    const exists = existsSync(abs) && statSync(abs).isFile();

    if (exists && JS_TS_EXT_RE.test(file) && !STUDIO_BROWSER_TEST_RE.test(file)) {
      relatedTargets.push(abs);
      continue;
    }

    // CSS, static assets, or deleted files under studio/src: run sibling tests in the same directory.
    if (file.startsWith('studio/src/')) {
      const parentDir = path.posix.dirname(file);
      for (const testFile of listDirTests(repoRoot, parentDir)) {
        directTests.add(testFile);
      }
    }
  }

  if (relatedTargets.length > MAX_RELATED_FILES) {
    return { mode: 'full', reason: `${relatedTargets.length} changed Studio/shared files exceeds cap (${MAX_RELATED_FILES})`, relatedTargets: [], directTests: [] };
  }
  if (relatedTargets.length === 0 && directTests.size === 0) {
    return { mode: 'skip', reason: 'No Studio test targets affected by changed files', relatedTargets: [], directTests: [] };
  }
  return {
    mode: 'changed',
    reason: `${relatedTargets.length} related target(s), ${directTests.size} direct test file(s)`,
    relatedTargets,
    directTests: [...directTests].sort(),
  };
}

function parseArgs(argv) {
  let base = '';
  let maxWorkers = '3';
  let dryRun = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base' && argv[i + 1]) {
      base = argv[++i];
    } else if (arg === '--max-workers' && argv[i + 1]) {
      maxWorkers = argv[++i];
    } else if (arg === '--dry-run') {
      dryRun = true;
    }
  }
  return { base, maxWorkers, dryRun };
}

function runCommand(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: process.env });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const { base: rawBase, maxWorkers, dryRun } = parseArgs(process.argv.slice(2));
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';

  let base = rawBase;
  if (!base) {
    try {
      base = execFileSync('git', ['rev-parse', 'HEAD^1'], { cwd: repoRoot, encoding: 'utf8' }).trim();
    } catch {
      base = '';
    }
  }

  let changedFiles = null;
  if (/^[a-f0-9]{40}$/.test(base) && !/^0+$/.test(base)) {
    const check = spawnSync('git', ['cat-file', '-e', `${base}^{commit}`], { cwd: repoRoot });
    if (check.status === 0) {
      changedFiles = execFileSync(
        'git',
        ['diff', '--relative', '--name-only', '--no-renames', '-z', base, 'HEAD'],
        { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
      ).split('\0').filter(Boolean);
    }
  }

  if (!changedFiles) {
    console.log('[studio-changed] Base commit unavailable; falling back to full Studio suite.');
    if (dryRun) {
      console.log(JSON.stringify({ mode: 'full', reason: 'missing base commit' }));
      process.exit(0);
    }
    process.exit(runCommand(npmBin, ['run', 'test:studio', '--', `--maxWorkers=${maxWorkers}`], repoRoot));
  }

  const plan = planStudioTestRun(changedFiles, repoRoot);
  console.log(`[studio-changed] mode=${plan.mode} (${plan.reason})`);
  if (dryRun) {
    console.log(JSON.stringify(plan));
    process.exit(0);
  }

  if (plan.mode === 'skip') {
    process.exit(0);
  }
  if (plan.mode === 'full') {
    process.exit(runCommand(npmBin, ['run', 'test:studio', '--', `--maxWorkers=${maxWorkers}`], repoRoot));
  }

  let status = 0;
  if (plan.relatedTargets.length > 0) {
    status = runCommand(
      npxBin,
      [
        'vitest', 'related', '--run',
        '--config', 'studio/vitest.config.ts',
        `--maxWorkers=${maxWorkers}`,
        '--passWithNoTests',
        ...plan.relatedTargets,
      ],
      repoRoot,
    );
  }
  if (status === 0 && plan.directTests.length > 0) {
    status = runCommand(
      npxBin,
      [
        'vitest', 'run',
        '--config', 'studio/vitest.config.ts',
        `--maxWorkers=${maxWorkers}`,
        ...plan.directTests,
      ],
      repoRoot,
    );
  }
  process.exit(status);
}
