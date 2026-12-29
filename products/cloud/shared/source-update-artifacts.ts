import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SOURCE_BUILD_OUTPUTS } from '../scripts/source-build-state.mjs';
import { retryBusyFs as retryWinBusyFs } from './fs-retry.ts';
import { readProjectZip } from './project-zip.ts';
import { downloadVerifiedBytes, mediaOrigin } from './repository-media.ts';

export const SOURCE_UPDATE_CDN_ORIGIN = mediaOrigin;
export const SOURCE_UPDATE_PREFIX = 'open-game/source-updates';
export const SOURCE_UPDATE_MANIFEST_KEY = `${SOURCE_UPDATE_PREFIX}/main/latest.json`;
export const SOURCE_UPDATE_BUNDLES_PREFIX = `${SOURCE_UPDATE_PREFIX}/bundles/`;
export const SOURCE_UPDATE_GIT_PREFIX = `${SOURCE_UPDATE_PREFIX}/git/`;
export const MAX_PREBUILT_STUDIO_ZIP_BYTES = 100 * 1024 * 1024;
export const MAX_GIT_BUNDLE_BYTES = 50 * 1024 * 1024;
export const DEFAULT_MANIFEST_TIMEOUT_MS = 6_000;
export const DEFAULT_MANIFEST_MAX_AGE_MS = 30 * 60 * 60 * 1000;
export const DEFAULT_PREBUILT_DOWNLOAD_TIMEOUT_MS = 60_000;
export const DEFAULT_GIT_BUNDLE_DOWNLOAD_TIMEOUT_MS = 60_000;

const SHA1_PATTERN = /^[a-f0-9]{40}$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const OFFICIAL_REMOTE_PATTERNS = [
  /^https:\/\/github\.com\/nexu-io\/opengame(?:\.git)?\/?$/i,
  /^git@github\.com:nexu-io\/opengame(?:\.git)?$/i,
  /^ssh:\/\/git@github\.com\/nexu-io\/opengame(?:\.git)?\/?$/i,
] as const;

export type PrebuiltStudioBundleMeta = {
  schemaVersion: 1;
  inputsSha256: string;
  outputsSha256: string;
  url: string;
  sha256: string;
  bytes: number;
};

export type GitBundleMeta = {
  commit: string;
  baseCommit: string;
  commitCount: number;
  url: string;
  sha256: string;
  bytes: number;
};

export type SourceUpdateManifest = {
  schemaVersion: 1;
  repo: 'nexu-io/opengame';
  branch: 'main';
  commit: string;
  publishedAt: string;
  studioBundle?: PrebuiltStudioBundleMeta;
  gitBundle?: GitBundleMeta;
};

export function isOfficialOpenGameRemoteUrl(remoteUrl: string | null | undefined): boolean {
  const trimmed = remoteUrl?.trim();
  if (!trimmed) return false;
  return OFFICIAL_REMOTE_PATTERNS.some(pattern => pattern.test(trimmed));
}

export function resolveSourceUpdateCdnOrigin(env: NodeJS.ProcessEnv, override?: string | null): string | null {
  if (override === null) return null;
  const raw = (override ?? env.OPENMOTION_UPDATE_CDN_ORIGIN)?.trim();
  if (raw !== undefined && raw !== '') {
    if (['0', 'false', 'off', 'no', 'none'].includes(raw.toLowerCase())) return null;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
      if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
      return parsed.origin;
    } catch {
      return null;
    }
  }
  return SOURCE_UPDATE_CDN_ORIGIN;
}

export function isPrebuiltStudioEnabled(env: NodeJS.ProcessEnv): boolean {
  const primary = env.OPENMOTION_UPDATE_PREBUILT_STUDIO?.trim().toLowerCase();
  const raw = primary || env.OPENMOTION_PREBUILT_STUDIO?.trim().toLowerCase();
  if (!raw) return true;
  return !['0', 'false', 'off', 'no'].includes(raw);
}

export function isSourceUpdateManifestFresh(
  manifest: SourceUpdateManifest,
  now: number,
  maxAgeMs = DEFAULT_MANIFEST_MAX_AGE_MS,
): boolean {
  if (!Number.isFinite(maxAgeMs) || maxAgeMs < 0) return false;
  const publishedAtMs = Date.parse(manifest.publishedAt);
  if (!Number.isFinite(publishedAtMs)) return false;
  return now - publishedAtMs <= maxAgeMs;
}

export function resolveGitMirrorUrl(env: NodeJS.ProcessEnv): string | null {
  const raw = env.OPENMOTION_UPDATE_GIT_MIRROR_URL?.trim();
  if (!raw || raw.startsWith('-')) return null;
  try {
    const parsed = new URL(raw);
    if (!['https:', 'ssh:'].includes(parsed.protocol)) return null;
    if (parsed.search || parsed.hash || /[\r\n\0]/.test(raw)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function validatePrebuiltStudioBundleMeta(
  value: unknown,
  cdnOrigin: string,
  expectedInputsSha256?: string,
): PrebuiltStudioBundleMeta {
  assert(value && typeof value === 'object' && !Array.isArray(value), 'Invalid prebuilt bundle metadata');
  const record = value as Record<string, unknown>;
  assert.equal(record.schemaVersion, 1, 'Unsupported prebuilt bundle metadata version');
  const inputsSha256 = typeof record.inputsSha256 === 'string' ? record.inputsSha256.trim().toLowerCase() : '';
  const outputsSha256 = typeof record.outputsSha256 === 'string' ? record.outputsSha256.trim().toLowerCase() : '';
  const sha256 = typeof record.sha256 === 'string' ? record.sha256.trim().toLowerCase() : '';
  const bytes = Number(record.bytes);
  const url = typeof record.url === 'string' ? record.url.trim() : '';

  assert(SHA256_PATTERN.test(inputsSha256), 'Invalid inputsSha256');
  assert(SHA256_PATTERN.test(outputsSha256), 'Invalid outputsSha256');
  assert(SHA256_PATTERN.test(sha256), 'Invalid bundle zip sha256');
  if (expectedInputsSha256) {
    assert.equal(inputsSha256, expectedInputsSha256.toLowerCase(), 'Prebuilt bundle inputsSha256 mismatch');
  }
  assert(Number.isSafeInteger(bytes) && bytes > 0 && bytes <= MAX_PREBUILT_STUDIO_ZIP_BYTES, 'Invalid prebuilt bundle byte length');
  const expectedUrl = `${cdnOrigin}/${SOURCE_UPDATE_BUNDLES_PREFIX}${inputsSha256}.zip`;
  assert.equal(url, expectedUrl, 'Prebuilt bundle URL must match its content-addressed CDN path');

  return {
    schemaVersion: 1,
    inputsSha256,
    outputsSha256,
    url,
    sha256,
    bytes,
  };
}

export function validateGitBundleMeta(value: unknown, cdnOrigin: string, expectedCommit?: string): GitBundleMeta {
  assert(value && typeof value === 'object' && !Array.isArray(value), 'Invalid git bundle metadata');
  const record = value as Record<string, unknown>;
  const commit = typeof record.commit === 'string' ? record.commit.trim().toLowerCase() : '';
  const baseCommit = typeof record.baseCommit === 'string' ? record.baseCommit.trim().toLowerCase() : '';
  const sha256 = typeof record.sha256 === 'string' ? record.sha256.trim().toLowerCase() : '';
  const commitCount = Number(record.commitCount);
  const bytes = Number(record.bytes);
  const url = typeof record.url === 'string' ? record.url.trim() : '';

  assert(SHA1_PATTERN.test(commit), 'Invalid git bundle commit SHA');
  assert(SHA1_PATTERN.test(baseCommit), 'Invalid git bundle baseCommit SHA');
  assert(SHA256_PATTERN.test(sha256), 'Invalid git bundle sha256');
  if (expectedCommit) {
    assert.equal(commit, expectedCommit.toLowerCase(), 'Git bundle commit does not match manifest commit');
  }
  assert(Number.isSafeInteger(commitCount) && commitCount > 0 && commitCount <= 500, 'Invalid git bundle commit count');
  assert(Number.isSafeInteger(bytes) && bytes > 0 && bytes <= MAX_GIT_BUNDLE_BYTES, 'Invalid git bundle byte length');
  const expectedUrl = `${cdnOrigin}/${SOURCE_UPDATE_GIT_PREFIX}${sha256}.bundle`;
  assert.equal(url, expectedUrl, 'Git bundle URL must match its content-addressed CDN path');

  return {
    commit,
    baseCommit,
    commitCount,
    url,
    sha256,
    bytes,
  };
}

export function validateSourceUpdateManifest(value: unknown, cdnOrigin: string): SourceUpdateManifest {
  assert(value && typeof value === 'object' && !Array.isArray(value), 'Invalid source update manifest');
  const record = value as Record<string, unknown>;
  assert.equal(record.schemaVersion, 1, 'Unsupported source update manifest version');
  assert.equal(record.repo, 'nexu-io/opengame', 'Unexpected source update manifest repository');
  assert.equal(record.branch, 'main', 'Unexpected source update manifest branch');
  const commit = typeof record.commit === 'string' ? record.commit.trim().toLowerCase() : '';
  assert(SHA1_PATTERN.test(commit), 'Invalid manifest commit SHA');
  const publishedAt = typeof record.publishedAt === 'string' && record.publishedAt.trim()
    ? record.publishedAt.trim()
    : '';
  assert(publishedAt.length > 0 && publishedAt.length <= 64, 'Missing manifest publishedAt timestamp');
  assert(Number.isFinite(Date.parse(publishedAt)), 'Invalid manifest publishedAt timestamp');

  const studioBundle = record.studioBundle !== undefined
    ? validatePrebuiltStudioBundleMeta(record.studioBundle, cdnOrigin)
    : undefined;
  const gitBundle = record.gitBundle !== undefined
    ? validateGitBundleMeta(record.gitBundle, cdnOrigin, commit)
    : undefined;

  return {
    schemaVersion: 1,
    repo: 'nexu-io/opengame',
    branch: 'main',
    commit,
    publishedAt,
    ...(studioBundle ? { studioBundle } : {}),
    ...(gitBundle ? { gitBundle } : {}),
  };
}

export async function fetchSourceUpdateManifest(
  cdnOrigin: string,
  options: { fetcher?: typeof fetch; timeoutMs?: number } = {},
): Promise<SourceUpdateManifest | null> {
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_MANIFEST_TIMEOUT_MS;
  try {
    const response = await fetcher(`${cdnOrigin}/${SOURCE_UPDATE_MANIFEST_KEY}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
      },
    });
    if (!response.ok) return null;
    const text = await response.text();
    if (!text || text.length > 64 * 1024) return null;
    return validateSourceUpdateManifest(JSON.parse(text), cdnOrigin);
  } catch {
    return null;
  }
}

export async function fetchPrebuiltStudioBundleMeta(
  cdnOrigin: string,
  inputsSha256: string,
  options: { fetcher?: typeof fetch; timeoutMs?: number } = {},
): Promise<PrebuiltStudioBundleMeta | null> {
  const normalizedInputs = inputsSha256.trim().toLowerCase();
  if (!SHA256_PATTERN.test(normalizedInputs)) return null;
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_MANIFEST_TIMEOUT_MS;
  try {
    const response = await fetcher(`${cdnOrigin}/${SOURCE_UPDATE_BUNDLES_PREFIX}${normalizedInputs}.json`, {
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    const text = await response.text();
    if (!text || text.length > 16 * 1024) return null;
    return validatePrebuiltStudioBundleMeta(JSON.parse(text), cdnOrigin, normalizedInputs);
  } catch {
    return null;
  }
}

export function isAllowedPrebuiltOutputPath(relativePath: string): boolean {
  if (!relativePath || relativePath.startsWith('/') || relativePath.includes('\\') || relativePath.includes('\0')) {
    return false;
  }
  const parts = relativePath.split('/');
  if (parts.some(segment => !segment || segment === '.' || segment === '..')) {
    return false;
  }
  return SOURCE_BUILD_OUTPUTS.some(
    output => relativePath === output || relativePath.startsWith(`${output}/`),
  );
}

export async function downloadVerifiedGitBundle(
  meta: GitBundleMeta,
  targetDirectory: string,
  options: { fetcher?: typeof fetch; timeoutMs?: number } = {},
): Promise<string> {
  const bytes = await downloadVerifiedBytes(meta.url, {
    bytes: meta.bytes,
    sha256: meta.sha256,
    fetcher: options.fetcher ?? fetch,
    redirect: 'error',
    timeoutMs: options.timeoutMs ?? DEFAULT_GIT_BUNDLE_DOWNLOAD_TIMEOUT_MS,
  });
  await mkdir(targetDirectory, { recursive: true });
  const stageDir = await mkdtemp(path.join(targetDirectory, 'git-bundle-'));
  const bundlePath = path.join(stageDir, `${meta.sha256}.bundle`);
  await writeFile(bundlePath, bytes, { mode: 0o600 });
  return bundlePath;
}

export async function installPrebuiltStudioBundle(
  repoRoot: string,
  inputsSha256: string,
  options: {
    cdnOrigin: string;
    manifest?: SourceUpdateManifest | null;
    fetcher?: typeof fetch;
    platform?: NodeJS.Platform;
    timeoutMs?: number;
    computeOutputsFingerprint: (root: string) => Promise<string>;
  },
): Promise<{ installed: boolean; meta?: PrebuiltStudioBundleMeta }> {
  const normalizedInputs = inputsSha256.trim().toLowerCase();
  if (!SHA256_PATTERN.test(normalizedInputs)) return { installed: false };

  let meta: PrebuiltStudioBundleMeta | null = null;
  if (options.manifest?.studioBundle?.inputsSha256 === normalizedInputs) {
    meta = validatePrebuiltStudioBundleMeta(options.manifest.studioBundle, options.cdnOrigin, normalizedInputs);
  } else {
    meta = await fetchPrebuiltStudioBundleMeta(options.cdnOrigin, normalizedInputs, {
      fetcher: options.fetcher,
      timeoutMs: DEFAULT_MANIFEST_TIMEOUT_MS,
    });
  }
  if (!meta) return { installed: false };

  const zipBytes = await downloadVerifiedBytes(meta.url, {
    bytes: meta.bytes,
    sha256: meta.sha256,
    fetcher: options.fetcher ?? fetch,
    redirect: 'error',
    timeoutMs: options.timeoutMs ?? DEFAULT_PREBUILT_STUDIO_ZIP_BYTES_TIMEOUT_MS(options.timeoutMs),
  });

  const files = readProjectZip(zipBytes);
  assert(files.has('studio/build/index.html'), 'Prebuilt Studio bundle is missing studio/build/index.html');
  for (const relOutput of SOURCE_BUILD_OUTPUTS) {
    assert(hasPrebuiltOutput(files, relOutput), `Prebuilt Studio bundle is missing required output: ${relOutput}`);
  }
  for (const relativePath of files.keys()) {
    assert(isAllowedPrebuiltOutputPath(relativePath), `Unexpected file in prebuilt Studio bundle: ${relativePath}`);
  }

  const installDir = path.join(repoRoot, '.artifacts/install');
  await mkdir(installDir, { recursive: true });
  const stageRoot = await mkdtemp(path.join(installDir, 'prebuilt-studio-'));
  const platform = options.platform ?? process.platform;
  const retryFs = <T>(work: () => Promise<T>) => retryWinBusyFs(work, { platform, deadlineMs: 2_500, baseDelayMs: 60 });

  try {
    for (const [relativePath, content] of files.entries()) {
      const targetPath = path.join(stageRoot, relativePath);
      await mkdir(path.dirname(targetPath), { recursive: true });
      await writeFile(targetPath, content);
    }

    const stagedOutputsSha = await options.computeOutputsFingerprint(stageRoot);
    assert.equal(stagedOutputsSha, meta.outputsSha256, 'Prebuilt Studio bundle outputsSha256 mismatch');

    for (const relOutput of SOURCE_BUILD_OUTPUTS) {
      assert(existsSync(path.join(stageRoot, relOutput)), `Staged prebuilt Studio bundle is missing required output: ${relOutput}`);
    }

    for (const relOutput of SOURCE_BUILD_OUTPUTS) {
      const stagedPath = path.join(stageRoot, relOutput);
      const destPath = path.join(repoRoot, relOutput);
      await retryFs(() => rm(destPath, { recursive: true, force: true }));
      await mkdir(path.dirname(destPath), { recursive: true });
      await retryFs(() => rename(stagedPath, destPath));
    }
    return { installed: true, meta };
  } finally {
    await rm(stageRoot, { recursive: true, force: true }).catch(() => {});
  }
}

function hasPrebuiltOutput(files: ReadonlyMap<string, Uint8Array>, relOutput: string): boolean {
  const prefix = `${relOutput}/`;
  for (const relativePath of files.keys()) {
    if (relativePath === relOutput || relativePath.startsWith(prefix)) return true;
  }
  return false;
}

function DEFAULT_PREBUILT_STUDIO_ZIP_BYTES_TIMEOUT_MS(override?: number): number {
  return typeof override === 'number' && Number.isFinite(override) && override > 0
    ? override
    : DEFAULT_PREBUILT_DOWNLOAD_TIMEOUT_MS;
}
