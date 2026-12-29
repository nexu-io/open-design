import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { lfsPointer } from '../shared/repository-template-catalog.ts';
import { mediaDigest, mediaKey, mediaOrigin, skillPreviewMedia, maxMediaBytes, downloadMedia, downloadVerifiedBytes, validateMediaLock, validateMediaManifest, type MediaLock } from '../shared/repository-media.ts';

export type CleanupChange = { path: string; content: string | null };
export type CleanupPlan = { schemaVersion: 1; sourceSHA: string; changes: CleanupChange[]; media: MediaLock[] };
export type TreeFile = { path: string; mode: string; sha: string; size: number; type: string };
type Inputs = { head: TreeFile[]; base: TreeFile[]; sourceSHA: string };
type Transfer = (file: MediaLock, bytes: Buffer) => Promise<void>;
const execute = promisify(execFile);
const textFile = /\.(?:md|html?|css|json|[cm]?[jt]sx?|txt|ya?ml)$/i;
const mediaFile = /\.(?:mp4|mov|webm|m4v|avi|mp3|wav|ogg|m4a|aac|flac|png|jpe?g|webp|avif|gif|woff2?|ttf|otf|motion)$/i;
const videoOrAudio = /\.(?:mp4|mov|webm|m4v|avi|mp3|wav|ogg|m4a|aac|flac|motion)$/i;
const catalogAsset = /^library\/templates\/catalog\/([a-z][a-z0-9-]+)\/source\/(assets\/[\w/.@+ -]+)$/;
const jsonBytes = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + '\n');

function replaceReference(text: string, relative: string, url: string) {
  const spellings = new Set([relative, relative.split('/').map(encodeURIComponent).join('/')]);
  for (const spelling of spellings) {
    const escaped = spelling.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(`(^|[\\s"'(=])(?:\\./)?${escaped}(?=[\\s"')?#]|$)`, 'gm'), (_, prefix: string) => prefix + url);
  }
  return text;
}

export async function prepareMediaCleanup(inputs: Inputs, read: (file: TreeFile) => Promise<Buffer>, transfer?: Transfer): Promise<CleanupPlan> {
  const files = new Map(inputs.head.filter(file => file.type === 'blob').map(file => [file.path, file]));
  const previous = new Map(inputs.base.map(file => [file.path, file.sha]));
  const originals = new Map<string, Buffer>(), edits = new Map<string, Buffer | null>();
  const load = async (name: string) => {
    if (!originals.has(name)) {
      const file = files.get(name);
      assert(file?.mode === '100644' || file?.mode === '100755', 'Require regular source file: ' + name);
      originals.set(name, await read(file));
    }
    return originals.get(name)!;
  };
  const candidates: TreeFile[] = [];
  for (const file of inputs.head) {
    if (file.type !== 'blob' || previous.get(file.path) === file.sha || !mediaFile.test(file.path)) continue;
    if (!skillPreviewMedia.test(file.path) && !/^(?:library|docs\/readme|examples)\//.test(file.path)) continue;
    if (file.path.startsWith('library/templates/catalog/') && !catalogAsset.test(file.path)) continue;
    const pointer = file.size <= 1024 ? lfsPointer(await load(file.path)) : null;
    if (skillPreviewMedia.test(file.path) || videoOrAudio.test(file.path) ||
      (pointer?.bytes ?? file.size) > (catalogAsset.test(file.path) ? 100_000 : 1024 * 1024)) candidates.push(file);
  }
  const locks: MediaLock[] = [];
  if (!candidates.length) return { schemaVersion: 1, sourceSHA: inputs.sourceSHA, changes: [], media: [] };
  for (const file of candidates) {
    assert(['100644', '100755'].includes(file.mode), 'Media must not be a symlink or submodule');
    if (file.path.startsWith('library/templates/catalog/')) assert(catalogAsset.test(file.path) && !file.path.endsWith('.motion'), 'Catalog media must be in source/assets/; archives are not source');
    assert(file.size <= maxMediaBytes, 'Git blob exceeds 50 MiB: ' + file.path);
    const raw = await load(file.path), pointer = lfsPointer(raw);
    assert(!raw.toString('utf8', 0, 64).startsWith('version https://git-lfs.github.com/spec/v1') || pointer, 'Malformed LFS pointer: ' + file.path);
    const bytes = pointer?.bytes ?? raw.length;
    assert(bytes > 0 && bytes <= maxMediaBytes, 'Media exceeds 50 MiB: ' + file.path);
    const sha256 = pointer?.sha256 ?? mediaDigest(raw);
    locks.push({ path: file.path, bytes, sha256, url: mediaOrigin + '/' + mediaKey(sha256, file.path) });
    validateMediaLock(locks.at(-1)!);
  }
  const manifestName = 'repository-media.json';
  const manifest = files.has(manifestName) ? validateMediaManifest(JSON.parse((await load(manifestName)).toString())) : { schemaVersion: 1 as const, files: [] as MediaLock[] };
  const templates = new Map<string, MediaLock[]>();
  const previousURLs = new Map<string, string>();
  for (const lock of locks) {
    edits.set(lock.path, null);
    const match = catalogAsset.exec(lock.path);
    if (match) templates.set(match[1], [...(templates.get(match[1]) ?? []), lock]);
    else {
      manifest.files = manifest.files.filter(file => file.path !== lock.path);
      manifest.files.push(lock);
    }
  }
  for (const [id, media] of templates) {
    const prefix = `library/templates/catalog/${id}/`, recordName = prefix + 'template.json';
    const record = JSON.parse((await load(recordName)).toString());
    const remote = new Map((record.remoteAssets ?? []).map((asset: { source: { path: string } }) => [asset.source.path, asset]));
    for (const lock of media) {
      const sourcePath = lock.path.slice((prefix + 'source/').length);
      const previous: any = remote.get(sourcePath);
      if (previous) previousURLs.set(previous.url, lock.url);
      remote.set(sourcePath, { url: lock.url, bytes: lock.bytes, sha256: lock.sha256, source: { path: sourcePath, bytes: lock.bytes, sha256: lock.sha256 } });
    }
    record.remoteAssets = [...remote.values()];
    edits.set(recordName, jsonBytes(record));
  }
  for (const file of inputs.head) {
    if (file.type !== 'blob' || !textFile.test(file.path) || file.size > 1024 * 1024 ||
      !(/^(?:docs\/|library\/|examples\/|README(?:\.[\w-]+)?\.md$)/.test(file.path)) || /\/(?:vendor|node_modules)\//.test(file.path) || /\/(?:manifest|template)\.json$/.test(file.path)) continue;
    const original = await load(file.path);
    let text = original.toString();
    for (const lock of locks) text = replaceReference(text, path.posix.relative(path.posix.dirname(file.path), lock.path), lock.url);
    for (const [previous, current] of previousURLs) text = replaceReference(text, previous, current);
    if (text !== original.toString()) edits.set(file.path, Buffer.from(text));
  }
  for (const [id, media] of templates) {
    const prefix = `library/templates/catalog/${id}/source/`, name = prefix + 'manifest.json';
    const sourceManifest = JSON.parse((await load(name)).toString());
    const entries = new Map<string, { path: string; bytes: number; sha256: string; [key: string]: unknown }>(
      sourceManifest.files.map((file: { path: string; bytes: number; sha256: string; [key: string]: unknown }) => [file.path, file]),
    );
    const mediaByPath = new Map<string, MediaLock>();
    for (const lock of media) {
      const relative = lock.path.slice(prefix.length);
      mediaByPath.set(relative, lock);
      entries.set(relative, { ...entries.get(relative), path: relative, bytes: lock.bytes, sha256: lock.sha256 });
    }
    for (const [filename, bytes] of edits) {
      if (!filename.startsWith(prefix) || filename === name || !bytes) continue;
      const relative = filename.slice(prefix.length);
      entries.set(relative, { ...entries.get(relative), path: relative, bytes: bytes.length, sha256: mediaDigest(bytes) });
    }
    sourceManifest.files = [...entries.values()].sort((a, b) => a.path.localeCompare(b.path));
    edits.set(name, jsonBytes(sourceManifest));
    const recordName = `library/templates/catalog/${id}/template.json`;
    const record = JSON.parse(edits.get(recordName)!.toString());
    record.entry.files = (record.entry.files ?? []).map((file: { path: string; bytes?: number; sha256?: string; url?: string; [key: string]: unknown }) => {
      const next = entries.get(file.path);
      if (!next) return file;
      const changed = next.bytes !== file.bytes || next.sha256 !== file.sha256;
      if (!changed) return file;
      const { url: _staleUrl, ...rest } = file;
      const transferred = mediaByPath.get(file.path);
      return {
        ...rest,
        path: next.path,
        bytes: next.bytes,
        sha256: next.sha256,
        ...(transferred ? { url: transferred.url } : {}),
      };
    });
    edits.set(recordName, jsonBytes(record));
  }
  if (locks.some(lock => !catalogAsset.test(lock.path))) {
    manifest.files.sort((a, b) => a.path.localeCompare(b.path));
    validateMediaManifest(manifest);
    edits.set(manifestName, jsonBytes(manifest));
    let ignore = files.has('.gitignore') ? (await load('.gitignore')).toString() : '';
    for (const file of manifest.files) if (!ignore.split('\n').includes('/' + file.path)) ignore += '\n/' + file.path;
    edits.set('.gitignore', Buffer.from(ignore.trimEnd() + '\n'));
  }
  const changes: CleanupChange[] = [];
  for (const [name, bytes] of edits) {
    const original = files.has(name) ? await load(name) : null;
    if (original && bytes?.equals(original)) continue;
    changes.push({ path: name, content: bytes?.toString('base64') ?? null });
  }
  // Finish building every metadata edit before publishing anything.
  for (const lock of locks) if (transfer) await transfer(lock, originals.get(lock.path)!);
  return { schemaVersion: 1, sourceSHA: inputs.sourceSHA, changes, media: locks };
}

let verifyProbeNonce = 0;

function isNotFoundStatusError(error: unknown): boolean {
  const match = (candidate: unknown) =>
    Boolean(
      candidate &&
        typeof candidate === 'object' &&
        (candidate as { code?: unknown }).code === 'ERR_ASSERTION' &&
        (candidate as { actual?: unknown }).actual === 404 &&
        (candidate as { expected?: unknown }).expected === 200,
    );
  return match(error) || (error instanceof Error && match(error.cause));
}

async function verifyPublishedMedia(
  lock: MediaLock,
  fetcher: typeof fetch,
  retryDelaysMs: readonly number[] = [0, 500, 1500],
): Promise<void> {
  try {
    await downloadMedia(lock, fetcher);
    return;
  } catch (error) {
    if (!isNotFoundStatusError(error)) throw error;
    // CDN edge/tiered caches can serve a negative-cached 404 on the bare URL even though HEAD
    // bypassed cache or put-object just succeeded. Re-verify exact bytes via a cache-busted query.
    let lastError: unknown = error;
    for (const delay of retryDelaysMs) {
      if (delay > 0) await setTimeout(delay);
      const probe = new URL(lock.url);
      probe.searchParams.set('verify', `${Date.now()}-${++verifyProbeNonce}`);
      try {
        await downloadVerifiedBytes(probe.href, { bytes: lock.bytes, sha256: lock.sha256, fetcher, redirect: 'error' });
        return;
      } catch (probeError) {
        if (!isNotFoundStatusError(probeError)) {
          throw new Error(`Media download failed for ${lock.path}: ${probeError instanceof Error ? probeError.message : String(probeError)}`, { cause: probeError });
        }
        lastError = probeError;
      }
    }
    throw new Error(`Media download failed for ${lock.path}: ${lastError instanceof Error ? lastError.message : String(lastError)}`, { cause: lastError });
  }
}

/** Conditional immutable writes and public byte verification; never overwrite an existing key. */
export async function publishMedia(lock: MediaLock, source: Buffer | (() => Promise<Buffer>), options: { endpoint: string; bucket: string; run?: (args: string[]) => Promise<void>; fetcher?: typeof fetch; verifyRetryDelaysMs?: readonly number[] }) {
  const verifySource = (bytes: Buffer) => {
    assert.equal(bytes.length, lock.bytes, `Media size mismatch: ${lock.path}`);
    assert.equal(mediaDigest(bytes), lock.sha256, `Media SHA-256 mismatch: ${lock.path}`);
  };
  if (Buffer.isBuffer(source)) verifySource(source);
  const endpoint = new URL(options.endpoint);
  assert(endpoint.protocol === 'https:' && endpoint.hostname.endsWith('.r2.cloudflarestorage.com') && endpoint.pathname === '/' && !endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash && !endpoint.port, 'Require the configured R2 HTTPS endpoint');
  assert(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(options.bucket), 'Invalid media bucket');
  validateMediaLock(lock);
  const key = mediaKey(lock.sha256, lock.path);
  assert.equal(lock.url, `${mediaOrigin}/${key}`, 'New media must use the OpenGame namespace');
  const fetcher = options.fetcher ?? fetch;
  const response = await fetcher(lock.url, { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(30_000) });
  if (response.status !== 404) {
    assert.equal(response.status, 200, 'Cannot determine whether immutable media already exists');
    await verifyPublishedMedia(lock, fetcher, options.verifyRetryDelaysMs); return;
  }
  const bytes = Buffer.isBuffer(source) ? source : await source();
  if (!Buffer.isBuffer(source)) verifySource(bytes);
  const directory = await mkdtemp(path.join(tmpdir(), 'openmotion-media-upload-'));
  try {
    const file = path.join(directory, 'media'); await writeFile(file, bytes);
    const args = ['--endpoint-url', endpoint.origin, '--region', 'auto', 's3api', 'put-object', '--bucket', options.bucket,
      '--key', key, '--body', file, '--if-none-match', '*', '--content-type', contentType(lock.path), '--cache-control', 'public, max-age=31536000, immutable'];
    try {
      if (options.run) await options.run(args);
      else await execute('aws', args, { timeout: 180_000, env: { ...process.env, AWS_PAGER: '', AWS_EC2_METADATA_DISABLED: 'true' } });
    } catch (error) { if (!/PreconditionFailed|\(412\)/.test(String(error))) throw error; }
    await verifyPublishedMedia(lock, fetcher, options.verifyRetryDelaysMs);
  } finally { await rm(directory, { recursive: true, force: true }); }
}

function contentType(name: string) {
  const types: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', avi: 'video/x-msvideo', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf' };
  return types[path.extname(name).slice(1).toLowerCase()] ?? 'application/octet-stream';
}
