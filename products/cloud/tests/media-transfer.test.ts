import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { prepareMediaCleanup, publishMedia, type TreeFile } from '../scripts/repository-media-publication.ts';
import { publishBeforeCleanup } from '../scripts/publish-repository-assets.ts';
import { pullMedia } from '../scripts/repository-media.ts';
import { downloadMedia, mediaDigest, mediaKey, mediaOrigin, validateMediaManifest, type MediaLock } from '../shared/repository-media.ts';
import { refreshManifest } from '../scripts/template-library.ts';
import { checkRepositoryStorage } from '../scripts/check-repository-storage.ts';

const sourceSHA = 'a'.repeat(40), prefix = 'library/templates/catalog/motion-demo/';
function fixture(mediaBytes = 128) {
  const bytes = Buffer.alloc(mediaBytes, 42), video = prefix + 'source/assets/reference.mp4';
  const record = { templateId: 'motion-demo', entry: { templateId: 'motion-demo', original: { templateName: 'Demo' }, files: [] }, locales: { en: {} }, localMedia: { preview: 'assets/reference.mp4' } };
  const contents = new Map<string, Buffer>([
    [video, bytes],
    [prefix + 'source/motion.md', Buffer.from('# Demo\n[Reference](assets/reference.mp4)\n')],
    [prefix + 'source/preview.html', Buffer.from('<video src="assets/reference.mp4"></video>')],
    [prefix + 'TEMPLATE.md', Buffer.from('# Usage')],
    [prefix + 'template.json', Buffer.from(JSON.stringify(record))],
    ['library/templates/catalog/catalog.json', Buffer.from(JSON.stringify({ schemaVersion: 1, publication: { defaultLocale: 'en', locales: ['en'] }, templateIds: ['motion-demo'] }))],
    ['repository-media.json', Buffer.from('{"schemaVersion":1,"files":[]}')],
    ['.gitignore', Buffer.from('.artifacts/\n')],
  ]);
  contents.set(prefix + 'source/manifest.json', Buffer.from(JSON.stringify({ files: [...contents].filter(([name]) => name.startsWith(prefix + 'source/')).map(([name, bytes]) => ({ path: name.slice((prefix + 'source/').length), bytes: bytes.length, sha256: mediaDigest(bytes) })) })));
  const tree = (): TreeFile[] => [...contents].map(([name, bytes]) => ({ path: name, type: 'blob', mode: '100644', sha: createHash('sha1').update(bytes).digest('hex'), size: bytes.length }));
  const read = async (file: TreeFile) => contents.get(file.path)!;
  const inputs = () => ({ head: tree(), base: [], sourceSHA });
  return { bytes, video, contents, tree, read, inputs };
}

async function isolated(t: { after: (fn: () => Promise<void>) => void }) {
  const directory = await mkdtemp(path.join(tmpdir(), 'openmotion-media-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function git(directory: string, args: string[], input?: string): string {
  const result = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: directory, input, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr); return result.stdout.trim();
}

test('cleanup preserves original media identity and roles while replacing guide links', async () => {
  const f = fixture();
  const plan = await prepareMediaCleanup(f.inputs(), f.read);
  assert.equal(plan.sourceSHA, sourceSHA); assert.equal(plan.media.length, 1);
  assert.equal(plan.changes.find(change => change.path === f.video)!.content, null);
  const value = (name: string) => Buffer.from(plan.changes.find(change => change.path === name)!.content!, 'base64').toString();
  const record = JSON.parse(value(prefix + 'template.json'));
  assert.equal(record.localMedia.preview, 'assets/reference.mp4');
  assert.deepEqual(record.remoteAssets[0].source, { path: 'assets/reference.mp4', bytes: f.bytes.length, sha256: mediaDigest(f.bytes) });
  assert(value(prefix + 'source/preview.html').includes(plan.media[0].url));
  const manifest = JSON.parse(value(prefix + 'source/manifest.json'));
  assert.equal(manifest.files.find((file: any) => file.path === 'preview.html').sha256, mediaDigest(Buffer.from(value(prefix + 'source/preview.html'))));
  assert(f.contents.has(f.video), 'Planning never changes the original files');
  assert.equal((await prepareMediaCleanup({ ...f.inputs(), base: f.tree() }, f.read)).media.length, 0, 'Unchanged media is not reuploaded');
});

test('cleanup preserves unchanged entry.files mimeType and url while updating rewritten and revised entries', async () => {
  const f = fixture();
  const unchangedMd = Buffer.from('# Guide\nNo media links here.\n');
  const unchangedMdSha = mediaDigest(unchangedMd);
  const unchangedMdUrl = `https://r.open-design.ai/files/${unchangedMdSha}`;
  const htmlBytes = f.contents.get(prefix + 'source/preview.html')!;
  const htmlSha = mediaDigest(htmlBytes);
  const oldVideoSha = 'b'.repeat(64);
  f.contents.set(prefix + 'source/motion.md', unchangedMd);
  const record = JSON.parse(f.contents.get(prefix + 'template.json')!.toString());
  record.entry.files = [
    { path: 'motion.md', mimeType: 'text/markdown', bytes: unchangedMd.length, sha256: unchangedMdSha, url: unchangedMdUrl },
    { path: 'preview.html', mimeType: 'text/html', bytes: htmlBytes.length, sha256: htmlSha, url: `https://r.open-design.ai/files/${htmlSha}` },
    { path: 'assets/reference.mp4', mimeType: 'video/mp4', bytes: 64, sha256: oldVideoSha, url: `https://r.open-design.ai/files/${oldVideoSha}` },
  ];
  f.contents.set(prefix + 'template.json', Buffer.from(JSON.stringify(record)));
  f.contents.set(prefix + 'source/manifest.json', Buffer.from(JSON.stringify({
    files: [
      { path: 'assets/reference.mp4', bytes: f.bytes.length, sha256: mediaDigest(f.bytes) },
      { path: 'motion.md', bytes: unchangedMd.length, sha256: unchangedMdSha },
      { path: 'preview.html', bytes: htmlBytes.length, sha256: htmlSha },
    ],
  })));
  const plan = await prepareMediaCleanup(f.inputs(), f.read);
  const value = (name: string) => Buffer.from(plan.changes.find(change => change.path === name)!.content!, 'base64').toString();
  const updatedRecord = JSON.parse(value(prefix + 'template.json'));
  const updatedHtml = Buffer.from(value(prefix + 'source/preview.html'));
  const mdEntry = updatedRecord.entry.files.find((file: any) => file.path === 'motion.md');
  const htmlEntry = updatedRecord.entry.files.find((file: any) => file.path === 'preview.html');
  const mediaEntry = updatedRecord.entry.files.find((file: any) => file.path === 'assets/reference.mp4');
  assert.deepEqual(mdEntry, {
    path: 'motion.md',
    mimeType: 'text/markdown',
    bytes: unchangedMd.length,
    sha256: unchangedMdSha,
    url: unchangedMdUrl,
  });
  assert.deepEqual(htmlEntry, {
    path: 'preview.html',
    mimeType: 'text/html',
    bytes: updatedHtml.length,
    sha256: mediaDigest(updatedHtml),
  });
  assert.deepEqual(mediaEntry, {
    path: 'assets/reference.mp4',
    mimeType: 'video/mp4',
    bytes: f.bytes.length,
    sha256: mediaDigest(f.bytes),
    url: plan.media[0].url,
  });
});

test('cleanup accepts LFS as an input and records legacy paths for verified optional downloads', async () => {
  const f = fixture(), name = 'docs/readme/demo.mp4';
  f.contents.set(name, Buffer.from(`version https://git-lfs.github.com/spec/v1\noid sha256:${mediaDigest(f.bytes)}\nsize ${f.bytes.length}\n`));
  const plan = await prepareMediaCleanup(f.inputs(), f.read);
  const manifest = validateMediaManifest(JSON.parse(Buffer.from(plan.changes.find(change => change.path === 'repository-media.json')!.content!, 'base64').toString()));
  assert.equal(manifest.files[0].path, name); assert.equal(manifest.files[0].sha256, mediaDigest(f.bytes));
  assert(Buffer.from(plan.changes.find(change => change.path === '.gitignore')!.content!, 'base64').toString().includes('/' + name));
});

test('prepares Skill preview animations and WebP posters for the hosted workflow', async t => {
  const f = fixture(), name = 'studio/src/motion/skill-covers/animated-card.gif';
  const poster = 'studio/src/motion/skill-covers/animated-card.webp';
  const posterBytes = Buffer.from('poster');
  const base = f.tree();
  f.contents.set(name, f.bytes); f.contents.set(poster, posterBytes);
  const plan = await prepareMediaCleanup({ ...f.inputs(), base }, f.read);
  assert.deepEqual(plan.media.map(file => file.path), [name, poster]);
  assert.equal(plan.changes.find(change => change.path === name)?.content, null);
  assert.equal(plan.changes.find(change => change.path === poster)?.content, null);
  const directory = await isolated(t);
  git(directory, ['init']);
  for (const filename of [name, poster]) {
    const file = path.join(directory, filename);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, f.contents.get(filename)!);
  }
  git(directory, ['add', '.']);
  const storageErrors = checkRepositoryStorage(directory).errors.join('\n');
  assert.match(storageErrors, /animated-card\.gif: Skill previews must use Git LFS/);
  assert.match(storageErrors, /animated-card\.webp: Skill previews must use Git LFS/);
  for (const change of plan.changes) {
    const file = path.join(directory, change.path);
    if (change.content === null) await rm(file);
    else await writeFile(file, Buffer.from(change.content, 'base64'));
  }
  git(directory, ['add', '.']);
  assert.deepEqual(checkRepositoryStorage(directory).errors, []);
  const byUrl = new Map(plan.media.map(file => [file.url, f.contents.get(file.path)!]));
  const fetcher = async (input: string | URL | Request) => new Response(new Uint8Array(byUrl.get(String(input))!));
  assert.deepEqual(await pullMedia(directory, undefined, fetcher), { selected: 0 });
  assert.deepEqual(await pullMedia(directory, 'studio/src/motion/skill-covers', fetcher), { selected: 2 });
  assert.deepEqual(await readFile(path.join(directory, name)), f.bytes);
  assert.deepEqual(await readFile(path.join(directory, poster)), posterBytes);
});

test('encoded filenames and a later revision of prepared media retain working references', async t => {
  const f = fixture(), name = prefix + 'source/assets/ref one.mp4';
  f.contents.set(name, f.bytes);
  f.contents.set(prefix + 'source/preview.html', Buffer.from('<video src="assets/ref%20one.mp4"></video>'));
  const first = await prepareMediaCleanup(f.inputs(), f.read);
  for (const change of first.changes) {
    if (change.content === null) f.contents.delete(change.path);
    else f.contents.set(change.path, Buffer.from(change.content, 'base64'));
  }
  const before = f.tree(), oldURL = first.media.find(file => file.path === name)!.url;
  assert(f.contents.get(prefix + 'source/preview.html')!.toString().includes(oldURL));
  const revised = Buffer.alloc(129, 43); f.contents.set(name, revised);
  const directory = await isolated(t);
  for (const [file, bytes] of f.contents) { await mkdir(path.dirname(path.join(directory, file)), { recursive: true }); await writeFile(path.join(directory, file), bytes); }
  await refreshManifest('motion-demo', path.join(directory, 'library/templates/catalog'));
  const manifest = JSON.parse(await readFile(path.join(directory, prefix + 'source/manifest.json'), 'utf8'));
  assert.equal(manifest.files.filter((file: any) => file.path === 'assets/ref one.mp4').length, 1);
  assert.equal(manifest.files.find((file: any) => file.path === 'assets/ref one.mp4').sha256, mediaDigest(revised));
  const next = await prepareMediaCleanup({ ...f.inputs(), base: before }, f.read);
  const guide = Buffer.from(next.changes.find(change => change.path === prefix + 'source/preview.html')!.content!, 'base64').toString();
  assert(!guide.includes(oldURL)); assert(guide.includes(next.media[0].url));
});

test('invalid input and a failed transfer cannot publish cleanup or mutate the input', async () => {
  const f = fixture(); let uploaded = false;
  const bad = f.inputs(); bad.head.find(file => file.path === f.video)!.mode = '120000';
  await assert.rejects(prepareMediaCleanup(bad, f.read, async () => { uploaded = true; })); assert.equal(uploaded, false);
  const tooLarge = f.inputs(); tooLarge.head.find(file => file.path === f.video)!.size = 50 * 1024 * 1024 + 1;
  await assert.rejects(prepareMediaCleanup(tooLarge, f.read, async () => { uploaded = true; }), /50 MiB/); assert.equal(uploaded, false);
  await assert.rejects(prepareMediaCleanup(f.inputs(), f.read, async () => { throw Error('Upload failed'); }), /Upload failed/);
  assert(f.contents.has(f.video));
});

test('failed upload, changed main and rejected cleanup never report completion', async () => {
  const f = fixture(), plan = await prepareMediaCleanup(f.inputs(), f.read); let pushed = false;
  const push = async () => { pushed = true; };
  const finalize = (upload: () => Promise<void>, currentHead: () => Promise<string>, cleanup = push) => publishBeforeCleanup({ upload, currentHead, cleanup, sourceSHA: plan.sourceSHA });
  await assert.rejects(finalize(async () => { throw Error('Upload failed'); }, async () => sourceSHA), /Upload failed/);
  assert.equal(pushed, false);
  await assert.rejects(finalize(async () => {}, async () => 'b'.repeat(40)), /main advanced/);
  assert.equal(pushed, false);
  await assert.rejects(finalize(async () => {}, async () => sourceSHA, async () => { throw Error('Write access denied'); }), /Write access denied/);
  await finalize(async () => {}, async () => sourceSHA); assert.equal(pushed, true);
});

test('public writes are conditional, confined to the media prefix and verified before success', async () => {
  const f = fixture(), lock = (await prepareMediaCleanup(f.inputs(), f.read)).media[0]; let stored = false, puts = 0;
  const fetcher = async (_: any, options?: any) => new Response(options?.method === 'HEAD' ? null : new Uint8Array(f.bytes), { status: stored ? 200 : 404 });
  const options = { endpoint: 'https://example.r2.cloudflarestorage.com', bucket: 'test-media', fetcher: fetcher as typeof fetch, run: async (args: string[]) => {
    assert.equal(args[args.indexOf('--key') + 1], mediaKey(lock.sha256, lock.path));
    assert.equal(args[args.indexOf('--if-none-match') + 1], '*');
    assert.equal(mediaDigest(await readFile(args[args.indexOf('--body') + 1])), lock.sha256);
    puts++; stored = true;
  } };
  await publishMedia(lock, f.bytes, options); assert.equal(puts, 1);
  await publishMedia(lock, f.bytes, options); assert.equal(puts, 1);
  assert(lock.url.startsWith(`${mediaOrigin}/open-game/media/sha256/`));
  const inherited = { ...lock, url: lock.url.replace('/open-game/', '/open-motion/') };
  assert.deepEqual(await downloadMedia(inherited, options.fetcher), f.bytes);
  await assert.rejects(publishMedia(inherited, f.bytes, options), /OpenGame namespace/);
  assert.equal(puts, 1);
  await assert.rejects(publishMedia(lock, Buffer.alloc(f.bytes.length), options),
    (error: Error) => error.message.startsWith(`Media SHA-256 mismatch: ${lock.path}`));
  await assert.rejects(publishMedia(lock, f.bytes, { ...options, fetcher: (async () => new Response(new Uint8Array(Buffer.alloc(lock.bytes)), { status: 200 })) as typeof fetch }), /SHA-256 mismatch/);
});

test('interrupted media streams retry from a fresh response and retain exact-byte verification', async () => {
  const bytes = Buffer.alloc(128, 42), sha256 = mediaDigest(bytes);
  const lock: MediaLock = { path: 'docs/readme/retry.webm', bytes: bytes.length, sha256, url: mediaOrigin + '/' + mediaKey(sha256, 'retry.webm') };
  let requests = 0;
  const fetcher = (async () => {
    if (++requests > 1) return new Response(new Uint8Array(bytes));
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(bytes.subarray(0, 8))); },
      pull(controller) { controller.error(new TypeError('terminated', { cause: { code: 'UND_ERR_RES_CONTENT_LENGTH_MISMATCH' } })); },
    }));
  }) as typeof fetch;
  assert.deepEqual(await downloadMedia(lock, fetcher), bytes);
  assert.equal(requests, 2);
  requests = 0;
  await assert.rejects(downloadMedia(lock, (async () => {
    requests++;
    throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
  }) as typeof fetch), /docs\/readme\/retry.webm/);
  assert.equal(requests, 3, 'An unavailable object cannot retry indefinitely');
});

test('media retries never accept or repeat HTTP failures, over-budget bodies or corrupt complete objects', async () => {
  const bytes = Buffer.alloc(128, 42), sha256 = mediaDigest(bytes);
  const lock: MediaLock = { path: 'docs/readme/retry.webm', bytes: bytes.length, sha256, url: mediaOrigin + '/' + mediaKey(sha256, 'retry.webm') };
  for (const response of [new Response(null, { status: 404 }), new Response(new Uint8Array(129)), new Response(new Uint8Array(128))]) {
    let requests = 0;
    await assert.rejects(downloadMedia(lock, (async () => { requests++; return response; }) as typeof fetch));
    assert.equal(requests, 1);
  }
});

test('optional media pulls restore exact bytes, reuse valid files and reject corrupt bodies and symlinks', async t => {
  const directory = await isolated(t), bytes = Buffer.alloc(128, 42), sha256 = mediaDigest(bytes);
  const lock: MediaLock = { path: 'docs/readme/demo.mp4', bytes: bytes.length, sha256, url: mediaOrigin + '/' + mediaKey(sha256, 'demo.mp4') };
  await writeFile(path.join(directory, 'repository-media.json'), JSON.stringify({ schemaVersion: 1, files: [lock] }));
  let requests = 0;
  const fetcher = (async () => { requests++; return new Response(new Uint8Array(bytes)); }) as typeof fetch;
  assert.deepEqual(await pullMedia(directory, 'docs/readme', fetcher), { selected: 1 });
  await pullMedia(directory, undefined, fetcher); assert.equal(requests, 1);
  assert.deepEqual(await readFile(path.join(directory, lock.path)), bytes);
  await assert.rejects(downloadMedia(lock, (async () => new Response(new Uint8Array(Buffer.alloc(129)))) as typeof fetch), /exceeds/);
  await assert.rejects(downloadMedia(lock, (async () => new Response(new Uint8Array(Buffer.alloc(128)))) as typeof fetch), /SHA-256/);
  await rm(path.join(directory, lock.path));
  await symlink(path.join(directory, 'repository-media.json'), path.join(directory, lock.path));
  await assert.rejects(pullMedia(directory, undefined, fetcher), /symlinks/);
});

test('publishMedia bypasses negative-cached CDN 404s on post-write verification without weakening integrity checks', async () => {
  const f = fixture(), lock = (await prepareMediaCleanup(f.inputs(), f.read)).media[0];
  let stored = false, puts = 0;
  const requested: string[] = [];
  const staleBareFetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = new URL(String(url));
    requested.push(`${init?.method ?? 'GET'} ${target.pathname}${target.search}`);
    if (init?.method === 'HEAD') return new Response(null, { status: stored ? 200 : 404 });
    // Simulate a Cloudflare edge cache serving a stale 404 for the bare URL while origin serves 200.
    if (!target.searchParams.has('verify')) return new Response(null, { status: 404 });
    return new Response(stored ? new Uint8Array(f.bytes) : null, { status: stored ? 200 : 404 });
  }) as typeof fetch;
  const baseOptions = {
    endpoint: 'https://example.r2.cloudflarestorage.com',
    bucket: 'test-media',
    verifyRetryDelaysMs: [0, 0, 0],
    run: async () => { puts++; stored = true; },
  };
  await publishMedia(lock, f.bytes, { ...baseOptions, fetcher: staleBareFetcher });
  assert.equal(puts, 1);
  assert(requested.some(entry => entry.includes('?verify=')), 'expected cache-busted verification probe');
  // Already-uploaded object where HEAD returns 200 but bare GET still hits stale cached 404.
  requested.length = 0;
  await publishMedia(lock, f.bytes, { ...baseOptions, fetcher: staleBareFetcher });
  assert.equal(puts, 1);
  assert(requested.some(entry => entry.includes('?verify=')), 'expected cache-busted verification probe after HEAD 200');
  // Propagation lag: bare GET + first cache-busted probe return 404, second probe succeeds.
  const lagProbes: string[] = [];
  await publishMedia(lock, f.bytes, {
    ...baseOptions,
    fetcher: (async (url: string | URL | Request, init?: RequestInit) => {
      const target = new URL(String(url));
      if (init?.method === 'HEAD') return new Response(null, { status: 200 });
      if (!target.searchParams.has('verify')) return new Response(null, { status: 404 });
      lagProbes.push(target.href);
      return lagProbes.length === 1
        ? new Response(null, { status: 404 })
        : new Response(new Uint8Array(f.bytes), { status: 200 });
    }) as typeof fetch,
  });
  assert.equal(lagProbes.length, 2);
  assert.equal(new Set(lagProbes).size, 2, 'each propagation retry must use a distinct cache-busting query');
  // Truly missing object still fails with HTTP 404 after exhausting all distinct cache-busted probes.
  const failedProbes: string[] = [];
  await assert.rejects(
    publishMedia(lock, f.bytes, {
      ...baseOptions,
      run: async () => {},
      fetcher: (async (url: string | URL | Request, init?: RequestInit) => {
        const target = new URL(String(url));
        if (init?.method !== 'HEAD' && target.searchParams.has('verify')) failedProbes.push(target.href);
        return new Response(null, { status: 404 });
      }) as typeof fetch,
    }),
    /HTTP 404/,
  );
  assert.equal(failedProbes.length, 3);
  assert.equal(new Set(failedProbes).size, 3, 'all three failure probes must use distinct cache-busting URLs');
  // Corrupted object on the cache-busted probe fails immediately on SHA-256 mismatch.
  let probeCalls = 0;
  await assert.rejects(
    publishMedia(lock, f.bytes, {
      ...baseOptions,
      fetcher: (async (url: string | URL | Request, init?: RequestInit) => {
        if (init?.method === 'HEAD') return new Response(null, { status: 200 });
        if (!new URL(String(url)).searchParams.has('verify')) return new Response(null, { status: 404 });
        probeCalls++;
        return new Response(new Uint8Array(Buffer.alloc(lock.bytes)), { status: 200 });
      }) as typeof fetch,
    }),
    /SHA-256 mismatch/,
  );
  assert.equal(probeCalls, 1);
});
