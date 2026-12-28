import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runFile } from '../../scripts/runtime-assets.mjs';
import {
  SOURCE_BUILD_OUTPUTS,
  sourceBuildInputsFingerprint,
  sourceBuildOutputsFingerprint,
} from '../../scripts/source-build-state.mjs';
import { zip } from '../../scripts/zip.mjs';
import { readProjectZip } from '../../shared/project-zip.ts';
import {
  MAX_GIT_BUNDLE_BYTES,
  MAX_PREBUILT_STUDIO_ZIP_BYTES,
  SOURCE_UPDATE_BUNDLES_PREFIX,
  SOURCE_UPDATE_CDN_ORIGIN,
  SOURCE_UPDATE_GIT_PREFIX,
  SOURCE_UPDATE_MANIFEST_KEY,
  fetchPrebuiltStudioBundleMeta,
  fetchSourceUpdateManifest,
  isAllowedPrebuiltOutputPath,
  validateGitBundleMeta,
  validatePrebuiltStudioBundleMeta,
  validateSourceUpdateManifest,
} from '../../shared/source-update-artifacts.ts';

export const MAX_PUBLISHED_GIT_BUNDLE_BYTES = 20 * 1024 * 1024;
export const GIT_BUNDLE_DEPTH_CANDIDATES = Object.freeze([60, 30, 15]);

const COMMIT_PATTERN = /^[a-f0-9]{40}$/;
const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';
const MANIFEST_CACHE = 'public, max-age=60, stale-while-revalidate=300';

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

export function validateStorageConfig({ endpoint, bucket, origin = SOURCE_UPDATE_CDN_ORIGIN }) {
  const api = new URL(endpoint);
  const publicUrl = new URL(origin);
  assert(
    api.protocol === 'https:'
      && api.hostname.endsWith('.r2.cloudflarestorage.com')
      && api.pathname === '/'
      && !api.port
      && !api.username
      && !api.password
      && !api.search
      && !api.hash,
    'Require an R2 S3 HTTPS origin',
  );
  assert(
    publicUrl.protocol === 'https:'
      && !publicUrl.username
      && !publicUrl.password
      && !publicUrl.search
      && !publicUrl.hash
      && publicUrl.pathname === '/',
    'Require a plain HTTPS public origin',
  );
  assert(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket || ''), 'Require the configured R2 bucket');
  return { endpoint: api.origin, bucket, origin: publicUrl.origin };
}

/**
 * Package SOURCE_BUILD_OUTPUTS (excluding *.map source maps) into a deterministic,
 * verified ZIP archive and compute its exact outputsSha256 fingerprint.
 */
export async function packagePrebuiltStudioOutputs(root, { origin = SOURCE_UPDATE_CDN_ORIGIN } = {}) {
  assert(existsSync(path.join(root, 'studio/build/index.html')), 'Missing studio/build/index.html; run npm run build:studio first');
  const inputsSha256 = await sourceBuildInputsFingerprint(root);
  const entries = [];

  async function walk(rel) {
    const abs = path.join(root, rel);
    const info = await lstat(abs).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!info) return;
    assert(!info.isSymbolicLink(), `Symlinks are not allowed in prebuilt Studio outputs: ${rel}`);
    if (info.isDirectory()) {
      for (const child of (await readdir(abs)).sort()) {
        await walk(path.posix.join(rel, child));
      }
      return;
    }
    if (rel.endsWith('.map')) return;
    assert(isAllowedPrebuiltOutputPath(rel), `Unexpected output path: ${rel}`);
    entries.push({ name: rel, data: await readFile(abs) });
  }

  for (const relOutput of SOURCE_BUILD_OUTPUTS) {
    assert(existsSync(path.join(root, relOutput)), `Missing required Studio build output: ${relOutput}`);
    await walk(relOutput);
    assert(
      entries.some(entry => entry.name === relOutput || entry.name.startsWith(`${relOutput}/`)),
      `Prebuilt package must include files for required output: ${relOutput}`,
    );
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  assert(entries.some(entry => entry.name === 'studio/build/index.html'), 'Prebuilt package must include studio/build/index.html');

  const zipBytes = zip(entries, { deflate: true });
  assert(zipBytes.length > 0 && zipBytes.length <= MAX_PREBUILT_STUDIO_ZIP_BYTES, `Prebuilt Studio zip exceeds size limit (${zipBytes.length} bytes)`);

  // Verify round-trip extraction via readProjectZip and compute exact outputsSha256 on staged outputs.
  const unpacked = readProjectZip(zipBytes);
  assert.equal(unpacked.size, entries.length, 'Round-trip ZIP entry count mismatch');

  const stageRoot = await mkdtemp(path.join(os.tmpdir(), 'om-prebuilt-fingerprint-'));
  let outputsSha256;
  try {
    for (const [rel, data] of unpacked.entries()) {
      const dest = path.join(stageRoot, rel);
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, data);
    }
    outputsSha256 = await sourceBuildOutputsFingerprint(stageRoot);
  } finally {
    await rm(stageRoot, { recursive: true, force: true });
  }

  const zipSha256 = sha256Hex(zipBytes);
  const meta = validatePrebuiltStudioBundleMeta({
    schemaVersion: 1,
    inputsSha256,
    outputsSha256,
    url: `${origin}/${SOURCE_UPDATE_BUNDLES_PREFIX}${inputsSha256}.zip`,
    sha256: zipSha256,
    bytes: zipBytes.length,
  }, origin, inputsSha256);

  return {
    meta,
    zipBytes,
    zipKey: `${SOURCE_UPDATE_BUNDLES_PREFIX}${inputsSha256}.zip`,
    metaKey: `${SOURCE_UPDATE_BUNDLES_PREFIX}${inputsSha256}.json`,
    fileCount: entries.length,
  };
}

/**
 * Create a compact incremental git bundle covering recent commits on HEAD (bounded to <= 20 MiB)
 * so non-shallow checkouts can fast-forward from our CDN when direct GitHub fetch fails.
 */
export async function createRecentGitBundle(
  root,
  commit,
  {
    origin = SOURCE_UPDATE_CDN_ORIGIN,
    run = runFile,
    depths = GIT_BUNDLE_DEPTH_CANDIDATES,
    maxBytes = MAX_PUBLISHED_GIT_BUNDLE_BYTES,
  } = {},
) {
  assert(COMMIT_PATTERN.test(commit), 'Require a 40-char commit SHA');
  const stageDir = await mkdtemp(path.join(os.tmpdir(), 'om-git-bundle-'));
  try {
    for (const depth of depths) {
      let baseCommit;
      try {
        baseCommit = (await run('git', ['-C', root, 'rev-parse', '--verify', `HEAD~${depth}^{commit}`])).trim().toLowerCase();
      } catch {
        continue;
      }
      if (!COMMIT_PATTERN.test(baseCommit) || baseCommit === commit) continue;
      const bundleFile = path.join(stageDir, `recent-${depth}.bundle`);
      await rm(bundleFile, { force: true });
      await run('git', ['-C', root, 'bundle', 'create', bundleFile, `${baseCommit}..HEAD`]);
      const bytes = await readFile(bundleFile);
      if (bytes.length === 0 || bytes.length > Math.min(maxBytes, MAX_GIT_BUNDLE_BYTES)) continue;
      const sha256 = sha256Hex(bytes);
      const meta = validateGitBundleMeta({
        commit,
        baseCommit,
        commitCount: depth,
        url: `${origin}/${SOURCE_UPDATE_GIT_PREFIX}${sha256}.bundle`,
        sha256,
        bytes: bytes.length,
      }, origin, commit);
      return {
        meta,
        bytes,
        key: `${SOURCE_UPDATE_GIT_PREFIX}${sha256}.bundle`,
      };
    }
    return null;
  } finally {
    await rm(stageDir, { recursive: true, force: true });
  }
}

export async function publishSourceUpdateArtifacts(
  root,
  config,
  {
    commit,
    run = runFile,
    fetcher = fetch,
    publishedAt = new Date().toISOString(),
  } = {},
) {
  const storage = validateStorageConfig(config);
  const resolvedCommit = (commit || (await run('git', ['-C', root, 'rev-parse', 'HEAD'])).trim()).toLowerCase();
  assert(COMMIT_PATTERN.test(resolvedCommit), 'Require a valid 40-char commit SHA');

  const s3Args = ['--endpoint-url', storage.endpoint, '--region', 'auto', 's3api'];
  const aws = async (operation, rest) => JSON.parse((await run('aws', [...s3Args, operation, '--bucket', storage.bucket, ...rest])) || '{}');

  const headExists = async (key) => {
    try {
      await aws('head-object', ['--key', key]);
      return true;
    } catch (error) {
      if (/Not Found|\(404\)|NoSuchKey/i.test(String(error?.message || error))) return false;
      throw error;
    }
  };

  const putBuffer = async (workDir, name, key, bytes, contentType, cacheControl, immutable) => {
    if (immutable && await headExists(key)) return false;
    const file = path.join(workDir, name);
    await writeFile(file, bytes);
    const extra = immutable ? ['--if-none-match', '*'] : [];
    try {
      await aws('put-object', [
        '--key', key,
        '--body', file,
        '--content-type', contentType,
        '--cache-control', cacheControl,
        ...extra,
      ]);
      return true;
    } catch (error) {
      if (immutable && /PreconditionFailed|412/i.test(String(error?.message || error))) return false;
      throw error;
    }
  };

  const verifyPublicBytes = async (key, expectedSha256, expectedBytes) => {
    const response = await fetcher(`${storage.origin}/${key}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: { 'Cache-Control': 'no-cache', 'User-Agent': 'OpenGame-source-update-publisher' },
    });
    assert(response.ok, `Public verification failed for ${key}: HTTP ${response.status}`);
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(body.length, expectedBytes, `Public byte length mismatch for ${key}`);
    assert.equal(sha256Hex(body), expectedSha256, `Public SHA-256 mismatch for ${key}`);
  };

  const workDir = await mkdtemp(path.join(os.tmpdir(), 'om-source-update-pub-'));
  try {
    const inputsSha256 = await sourceBuildInputsFingerprint(root);
    let studioBundle = await fetchPrebuiltStudioBundleMeta(storage.origin, inputsSha256, { fetcher });
    let uploadedStudioBundle = false;

    if (!studioBundle) {
      const packaged = await packagePrebuiltStudioOutputs(root, { origin: storage.origin });
      const metaBytes = Buffer.from(JSON.stringify(packaged.meta, null, 2) + '\n', 'utf8');
      await putBuffer(workDir, 'studio.zip', packaged.zipKey, packaged.zipBytes, 'application/zip', IMMUTABLE_CACHE, true);
      await putBuffer(workDir, 'studio.json', packaged.metaKey, metaBytes, 'application/json; charset=utf-8', IMMUTABLE_CACHE, true);
      await verifyPublicBytes(packaged.zipKey, packaged.meta.sha256, packaged.meta.bytes);
      await verifyPublicBytes(packaged.metaKey, sha256Hex(metaBytes), metaBytes.length);
      studioBundle = packaged.meta;
      uploadedStudioBundle = true;
    }

    const existingManifest = await fetchSourceUpdateManifest(storage.origin, { fetcher });
    let gitBundleMeta = existingManifest?.commit === resolvedCommit ? existingManifest.gitBundle : undefined;
    let uploadedGitBundle = false;
    if (!gitBundleMeta) {
      const gitBundlePkg = await createRecentGitBundle(root, resolvedCommit, { origin: storage.origin, run });
      if (gitBundlePkg) {
        uploadedGitBundle = await putBuffer(
          workDir,
          'recent.bundle',
          gitBundlePkg.key,
          gitBundlePkg.bytes,
          'application/octet-stream',
          IMMUTABLE_CACHE,
          true,
        );
        await verifyPublicBytes(gitBundlePkg.key, gitBundlePkg.meta.sha256, gitBundlePkg.meta.bytes);
        gitBundleMeta = gitBundlePkg.meta;
      }
    }

    const manifest = validateSourceUpdateManifest({
      schemaVersion: 1,
      repo: 'nexu-io/opengame',
      branch: 'main',
      commit: resolvedCommit,
      publishedAt,
      ...(studioBundle ? { studioBundle } : {}),
      ...(gitBundleMeta ? { gitBundle: gitBundleMeta } : {}),
    }, storage.origin);
    const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    await putBuffer(workDir, 'latest.json', SOURCE_UPDATE_MANIFEST_KEY, manifestBytes, 'application/json; charset=utf-8', MANIFEST_CACHE, false);
    await verifyPublicBytes(SOURCE_UPDATE_MANIFEST_KEY, sha256Hex(manifestBytes), manifestBytes.length);

    return {
      manifest,
      uploadedStudioBundle,
      uploadedGitBundle,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/**
 * Package the prebuilt Studio bundle and the incremental git bundle exactly as
 * publication would, without credentials or uploads. PR runs use this to prove
 * the publisher can install, build and package the current source.
 */
export async function dryRunSourceUpdateArtifacts(root, { origin = SOURCE_UPDATE_CDN_ORIGIN, run = runFile } = {}) {
  const commit = (await run('git', ['-C', root, 'rev-parse', 'HEAD'])).trim().toLowerCase();
  assert(COMMIT_PATTERN.test(commit), 'Require a valid 40-char commit SHA');
  const packaged = await packagePrebuiltStudioOutputs(root, { origin });
  const gitBundle = await createRecentGitBundle(root, commit, { origin, run });
  return {
    commit,
    studioBundle: { ...packaged.meta, fileCount: packaged.fileCount },
    gitBundle: gitBundle?.meta ?? null,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const mode = process.argv[2];
  const origin = process.env.OPENGAME_UPDATE_PUBLIC_ORIGIN || SOURCE_UPDATE_CDN_ORIGIN;

  if (mode === '--check-bundle') {
    const inputsSha256 = await sourceBuildInputsFingerprint(root);
    const existing = await fetchPrebuiltStudioBundleMeta(origin, inputsSha256);
    const exists = Boolean(existing);
    if (process.env.GITHUB_OUTPUT) {
      await appendFile(process.env.GITHUB_OUTPUT, `inputs_sha256=${inputsSha256}\nbundle_exists=${exists}\n`);
    }
    console.log(JSON.stringify({ inputsSha256, bundleExists: exists }, null, 2));
  } else if (mode === '--publish') {
    const result = await publishSourceUpdateArtifacts(root, {
      endpoint: process.env.MOTION_R2_ENDPOINT || '',
      bucket: process.env.MOTION_R2_BUCKET || '',
      origin,
    });
    console.log(JSON.stringify({
      commit: result.manifest.commit,
      uploadedStudioBundle: result.uploadedStudioBundle,
      uploadedGitBundle: result.uploadedGitBundle,
      studioBundleBytes: result.manifest.studioBundle?.bytes ?? null,
      gitBundleBytes: result.manifest.gitBundle?.bytes ?? null,
    }, null, 2));
  } else if (mode === '--dry-run') {
    console.log(JSON.stringify(await dryRunSourceUpdateArtifacts(root, { origin }), null, 2));
  } else {
    throw new Error('Usage: node .github/scripts/publish-source-update.mjs <--check-bundle|--publish|--dry-run>');
  }
}
