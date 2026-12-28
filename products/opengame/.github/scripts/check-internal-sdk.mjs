import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const GUARDED_PACKAGES = [
  '@powerformer-internal/pilot-sdk',
  '@powerformer-internal/shelf-sdk',
];

const STRICT_CANONICAL_SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const FULL_SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const SHA512_INTEGRITY_RE = /^sha512-([A-Za-z0-9+/]+={0,2})$/;
const DOWNGRADE_TOKEN = '[allow-sdk-downgrade]';

/**
 * Determine whether the internal SDK main-branch guard should enforce for this run.
 */
export function resolveEnforcementScope(env = process.env, { enforce = false } = {}) {
  if (enforce) {
    return { enforce: true, reason: 'explicit --enforce flag' };
  }
  const eventName = env.GITHUB_EVENT_NAME ?? '';
  const ref = env.GITHUB_REF ?? '';
  const baseRef = env.PR_BASE_REF || env.GITHUB_BASE_REF || '';

  if (eventName === 'push' && ref === 'refs/heads/main') {
    return { enforce: true, reason: 'push to refs/heads/main' };
  }
  if (eventName === 'pull_request' && baseRef === 'main') {
    return { enforce: true, reason: 'pull_request targeting main' };
  }

  return {
    enforce: false,
    reason: `event=${eventName || 'local'} ref=${ref || 'unset'} base=${baseRef || 'unset'}`,
  };
}

/**
 * Parse a SemVer 2.0.0 string into comparable numeric/prerelease components.
 */
export function parseSemver(version) {
  if (typeof version !== 'string') {
    throw new Error(`Invalid SemVer value: ${String(version)}`);
  }
  const match = FULL_SEMVER_RE.exec(version);
  if (!match) {
    throw new Error(`Invalid SemVer string "${version}"`);
  }
  const prerelease = match[4] ? match[4].split('.') : [];
  for (const id of prerelease) {
    if (/^\d+$/.test(id) && id.length > 1 && id.startsWith('0')) {
      throw new Error(`Invalid SemVer prerelease identifier with leading zero in "${version}"`);
    }
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
  };
}

/**
 * Compare two SemVer 2.0.0 version strings. Returns -1, 0, or 1.
 */
export function semverCompare(left, right) {
  const a = parseSemver(left);
  const b = parseSemver(right);

  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1;
  }

  const aPre = a.prerelease;
  const bPre = b.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) {
      const an = BigInt(ai);
      const bn = BigInt(bi);
      if (an !== bn) return an > bn ? 1 : -1;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1;
    } else if (ai !== bi) {
      return ai > bi ? 1 : -1;
    }
  }
  return 0;
}

function collectInternalOverrides(overrides, prefix = 'overrides', found = []) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    return found;
  }
  for (const [key, value] of Object.entries(overrides)) {
    const pathKey = `${prefix}.${key}`;
    if (key.startsWith('@powerformer-internal/')) {
      found.push(pathKey);
    }
    if (value && typeof value === 'object') {
      collectInternalOverrides(value, pathKey, found);
    }
  }
  return found;
}

function isValidSha512Integrity(integrity) {
  if (typeof integrity !== 'string') return false;
  const match = SHA512_INTEGRITY_RE.exec(integrity);
  if (!match) return false;
  return Buffer.from(match[1], 'base64').length === 64;
}

const INTERNAL_NPM_HOST = 'npm.powerformer.net';

function expectedResolvedUrl(pkg, version) {
  const name = pkg.split('/')[1];
  return ['https:/', INTERNAL_NPM_HOST, `@powerformer-internal/${name}`, '-', `${name}-${version}.tgz`].join('/');
}

/**
 * Validate internal SDK lockfile and version invariants for main-branch enforcement.
 */
export function validateInternalSdks({
  packageJson,
  packageLockJson,
  basePackageJson = null,
  allowDowngrade = false,
  packages = GUARDED_PACKAGES,
}) {
  const errors = [];

  for (const overridePath of collectInternalOverrides(packageJson?.overrides, 'package.json#overrides')) {
    errors.push(`Disallowed npm override on internal SDK: ${overridePath}`);
  }
  for (const overridePath of collectInternalOverrides(
    packageLockJson?.packages?.['']?.overrides,
    'package-lock.json#packages[""].overrides',
  )) {
    errors.push(`Disallowed npm override on internal SDK: ${overridePath}`);
  }

  const lockPackages = packageLockJson?.packages ?? {};
  const lockRootOptionalDeps = lockPackages['']?.optionalDependencies ?? {};

  for (const pkg of packages) {
    for (const lockKey of Object.keys(lockPackages)) {
      if (lockKey !== `node_modules/${pkg}` && lockKey.endsWith(`/node_modules/${pkg}`)) {
        errors.push(`Nested duplicate copy of ${pkg} in package-lock.json at "${lockKey}"`);
      }
    }

    // Public source installations cannot reach the private registry, so the SDKs stay optional:
    // npm skips them there, while cloud installers verify that both were installed.
    for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
      if (packageJson?.[section]?.[pkg] !== undefined) {
        errors.push(`${pkg} must be declared in package.json optionalDependencies, not ${section}`);
      }
    }
    if (lockPackages['']?.dependencies?.[pkg] !== undefined) {
      errors.push(`${pkg} must be declared in package-lock.json[""].optionalDependencies, not dependencies`);
    }

    const pkgDep = packageJson?.optionalDependencies?.[pkg];
    const lockRootDep = lockRootOptionalDeps[pkg];
    const lockEntry = lockPackages[`node_modules/${pkg}`];
    const lockVersion = lockEntry?.version;
    // Base revisions before the optional move declared the SDKs in dependencies.
    const baseDep = basePackageJson?.optionalDependencies?.[pkg] ?? basePackageJson?.dependencies?.[pkg];

    const anyHeadPresent =
      pkgDep !== undefined || lockRootDep !== undefined || lockEntry !== undefined;

    if (!anyHeadPresent) {
      if (baseDep !== undefined && !allowDowngrade) {
        errors.push(
          `${pkg} was removed from optionalDependencies (base main had ${baseDep}); pass --allow-downgrade or include ${DOWNGRADE_TOKEN} to allow removal`,
        );
      }
      continue;
    }

    if (
      typeof pkgDep !== 'string' ||
      typeof lockRootDep !== 'string' ||
      typeof lockVersion !== 'string' ||
      pkgDep !== lockRootDep ||
      pkgDep !== lockVersion
    ) {
      errors.push(
        `${pkg} 3-point version mismatch: package.json="${pkgDep ?? 'missing'}", ` +
          `package-lock.json[""].optionalDependencies="${lockRootDep ?? 'missing'}", ` +
          `package-lock.json["node_modules/${pkg}"].version="${lockVersion ?? 'missing'}"`,
      );
      continue;
    }

    if (!STRICT_CANONICAL_SEMVER_RE.test(pkgDep)) {
      errors.push(
        `${pkg} version "${pkgDep}" must be strict canonical SemVer (MAJOR.MINOR.PATCH with no prerelease, build metadata, range, or protocol)`,
      );
      continue;
    }

    if (lockEntry.optional !== true) {
      errors.push(`${pkg} package-lock.json entry must be marked optional`);
    }

    if (!isValidSha512Integrity(lockEntry.integrity)) {
      errors.push(
        `${pkg} package-lock.json integrity must be a valid sha512-... digest decoding to 64 bytes`,
      );
    }

    const expectedResolved = expectedResolvedUrl(pkg, pkgDep);
    if (lockEntry.resolved !== undefined && lockEntry.resolved !== expectedResolved) {
      errors.push(
        `${pkg} package-lock.json resolved="${lockEntry.resolved}" must be omitted or exact "${expectedResolved}"`,
      );
    }

    if (typeof baseDep === 'string') {
      let cmp;
      try {
        cmp = semverCompare(pkgDep, baseDep);
      } catch (error) {
        if (!allowDowngrade) {
          errors.push(
            `${pkg} base version "${baseDep}" could not be compared with "${pkgDep}": ${error.message}`,
          );
        }
        continue;
      }
      if (cmp < 0 && !allowDowngrade) {
        errors.push(
          `${pkg} version downgrade blocked on main: ${baseDep} -> ${pkgDep} (use ${DOWNGRADE_TOKEN} in PR title/commit message or --allow-downgrade)`,
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
  };
}

function readGitText(cwd, args) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

const NON_ZERO_SHA_RE = /^[a-f0-9]{40}$/i;

export function resolveBaseRef(env = process.env, explicitBaseRef = null) {
  if (explicitBaseRef) return explicitBaseRef;
  const eventName = env.GITHUB_EVENT_NAME ?? '';
  if (eventName === 'pull_request') return 'origin/main';
  if (eventName === 'push') {
    const before = env.PUSH_BEFORE_SHA ?? '';
    return NON_ZERO_SHA_RE.test(before) && !/^0+$/.test(before) ? before : 'HEAD~1';
  }
  return null;
}

function hasDowngradeEscapeHatch({ env, cwd, allowDowngradeFlag, baseRef }) {
  if (allowDowngradeFlag) return true;
  if ((env.PR_TITLE ?? '').includes(DOWNGRADE_TOKEN)) return true;
  if ((env.PR_BODY ?? '').includes(DOWNGRADE_TOKEN)) return true;
  if ((env.COMMIT_MESSAGE ?? '').includes(DOWNGRADE_TOKEN)) return true;

  const headRef = env.PR_HEAD_REF || 'HEAD';
  const headMsg = readGitText(cwd, ['log', '-1', '--pretty=%B', headRef]);
  if (headMsg && headMsg.includes(DOWNGRADE_TOKEN)) return true;

  if (headRef !== 'HEAD') {
    const mergeHeadMsg = readGitText(cwd, ['log', '-1', '--pretty=%B', 'HEAD']);
    if (mergeHeadMsg && mergeHeadMsg.includes(DOWNGRADE_TOKEN)) return true;
  }

  const rangeBase = baseRef || 'origin/main';
  const rangeMsg = readGitText(cwd, ['log', `${rangeBase}..${headRef}`, '--pretty=%B']);
  if (rangeMsg && rangeMsg.includes(DOWNGRADE_TOKEN)) return true;

  return false;
}

function parseCliArgs(argv) {
  const opts = {
    cwd: process.cwd(),
    packageJsonPath: null,
    packageLockPath: null,
    basePackageJsonPath: null,
    baseRef: null,
    enforce: false,
    allowDowngrade: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--enforce') opts.enforce = true;
    else if (arg === '--allow-downgrade') opts.allowDowngrade = true;
    else if (arg === '--cwd') opts.cwd = path.resolve(argv[++i]);
    else if (arg === '--package-json') opts.packageJsonPath = path.resolve(argv[++i]);
    else if (arg === '--package-lock') opts.packageLockPath = path.resolve(argv[++i]);
    else if (arg === '--base-package-json') opts.basePackageJsonPath = path.resolve(argv[++i]);
    else if (arg === '--base-ref') opts.baseRef = argv[++i];
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

export async function runCli(argv = process.argv.slice(2), env = process.env) {
  const opts = parseCliArgs(argv);
  const scope = resolveEnforcementScope(env, { enforce: opts.enforce });
  if (!scope.enforce) {
    console.log(`Skipping internal SDK main-branch guard (${scope.reason}).`);
    return 0;
  }

  const pkgPath = opts.packageJsonPath ?? path.join(opts.cwd, 'package.json');
  const lockPath = opts.packageLockPath ?? path.join(opts.cwd, 'package-lock.json');

  const packageJson = JSON.parse(await readFile(pkgPath, 'utf8'));
  const packageLockJson = JSON.parse(await readFile(lockPath, 'utf8'));

  let basePackageJson = null;
  const candidateRef = resolveBaseRef(env, opts.baseRef);
  if (opts.basePackageJsonPath) {
    basePackageJson = JSON.parse(await readFile(opts.basePackageJsonPath, 'utf8'));
  } else if (candidateRef) {
    const raw = readGitText(opts.cwd, ['show', `${candidateRef}:package.json`]);
    if (!raw) {
      console.error(
        `Internal SDK main-branch guard failed: could not read base ${candidateRef}:package.json for non-regression check`,
      );
      return 1;
    }
    basePackageJson = JSON.parse(raw);
  }

  const allowDowngrade = hasDowngradeEscapeHatch({
    env,
    cwd: opts.cwd,
    allowDowngradeFlag: opts.allowDowngrade,
    baseRef: candidateRef,
  });

  const result = validateInternalSdks({
    packageJson,
    packageLockJson,
    basePackageJson,
    allowDowngrade,
  });

  if (!result.ok) {
    console.error('Internal SDK main-branch guard failed:');
    for (const err of result.errors) {
      console.error(`- ${err}`);
    }
    return 1;
  }

  console.log(`Internal SDK main-branch guard passed (${scope.reason}).`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const code = await runCli();
  process.exitCode = code;
}
