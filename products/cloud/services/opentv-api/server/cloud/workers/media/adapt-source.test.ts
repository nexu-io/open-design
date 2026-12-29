import assert from 'node:assert/strict';
import { lstat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { downloadAdaptSource } from './adapt-source.ts';
import { mediaConfig, withSandbox } from './runtime.ts';

const page = 'https://www.bilibili.com/video/BV1xx411c7mD?p=1';
const enabled = { OPENTV_ADAPT_PLATFORM_IMPORT: '1' };
async function unexpected(): Promise<string> { throw new Error('Unexpected transport'); }

test('platform pages require an exact worker opt-in, even when submitted through the queue', async () => {
  for (const value of [undefined, '0', 'true']) {
    await withSandbox(mediaConfig({ OPENTV_ADAPT_PLATFORM_IMPORT: value }), async s => {
      await assert.rejects(downloadAdaptSource(s, page, unexpected, unexpected), /EXTERNAL_SITE_UNSUPPORTED/);
    });
  }
});

test('platform opt-in never routes direct files to the page resolver', async () => {
  for (const env of [{}, enabled]) {
    await withSandbox(mediaConfig(env), async s => {
      for (const ext of ['MP4', 'mov', 'webm']) {
        const raw = 'https://www.bilibili.com/file.' + ext + '?sig=abc';
        const file = await downloadAdaptSource(s, raw, async (sandbox, url, name, video) => {
          assert.equal(sandbox, s);
          assert.deepEqual([url, name, video], [raw, 'source', true]);
          return 'direct';
        }, unexpected);
        assert.equal(file, 'direct');
      }
    });
  }
});

test('malformed, credentialed and unlisted page URLs cannot reach either transport', async () => {
  await withSandbox(mediaConfig(enabled), async s => {
    for (const raw of ['not-a-url', 'file://b23.tv/clip', 'https://name@b23.tv/clip',
      'https://b23.tv:8888/clip', 'http://127.0.0.1/', 'https://bilibili.com.invalid/video',
      'https://example.org/?next=https://b23.tv/clip']) {
      await assert.rejects(downloadAdaptSource(s, raw, unexpected, unexpected), /UNSAFE_URL|EXTERNAL_SITE_UNSUPPORTED/);
    }
  });
});

test('supported pages use the sandbox signal and charge disk until cleanup', async () => {
  const config = mediaConfig(enabled);
  const initial = config.disk.available;
  const file = await withSandbox(config, async s => {
    const source = await downloadAdaptSource(s, page + '#fragment', unexpected, async (url, dir, { signal }) => {
      assert.equal(url, page);
      assert.equal(signal, s.signal);
      assert.equal(dir, s.dir);
      const path = join(dir, 'source.mp4');
      await writeFile(path, 'data');
      return path;
    });
    assert.equal(config.disk.available, initial - 4);
    return source;
  });
  assert.equal(config.disk.available, initial);
  await assert.rejects(lstat(file), { code: 'ENOENT' });
});

test('empty, oversized, symlinked and out-of-sandbox resolver results are rejected', async () => {
  const config = mediaConfig({ ...enabled, OPENTV_UPLOAD_MAX_BYTES: '3' });
  const initial = config.disk.available;
  for (const value of ['', 'data', 'symlink', 'outside']) {
    await assert.rejects(withSandbox(config, s => downloadAdaptSource(s, page, unexpected, async (_, dir) => {
      const path = join(dir, 'source.mp4');
      if (value === 'outside') return join(dir, '..', 'source.mp4');
      if (value === 'symlink') {
        await writeFile(join(dir, 'other'), 'x');
        await symlink('other', path);
      } else await writeFile(path, value);
      return path;
    })), /Invalid platform media|Media too large/);
    assert.equal(config.disk.available, initial);
  }
});

test('an in-flight download is cancelled on shared scratch exhaustion and partial files are removed', async () => {
  const config = mediaConfig({ ...enabled, OPENTV_WORKER_TMP_MAX_BYTES: '6' });
  let dir = '';
  await withSandbox(config, async other => {
    await other.save('concurrent', (async function* () { yield Buffer.from('abc'); })());
    await assert.rejects(withSandbox(config, s => downloadAdaptSource(s, 'https://b23.tv/clip', unexpected,
      async (_, root, { signal }) => {
        dir = root;
        await writeFile(join(root, 'source.part'), 'data');
        await delay(2000, undefined, { signal });
        throw new Error('Expected cancellation');
      })), /Media scratch space exhausted/);
    assert.equal(config.disk.available, 3);
  });
  assert.equal(config.disk.available, 6);
  assert.ok(dir);
  await assert.rejects(lstat(dir), { code: 'ENOENT' });
});

test('cancelled jobs cannot launch a resolver or accept late output', async () => {
  await withSandbox(mediaConfig(enabled), async s => {
    await assert.rejects(downloadAdaptSource({ ...s, signal: AbortSignal.abort() }, page, unexpected, unexpected),
      { name: 'AbortError' });
  });
  const config = mediaConfig({ ...enabled, OPENTV_FFMPEG_TIMEOUT_MS: '30' });
  await assert.rejects(withSandbox(config, s => downloadAdaptSource(s, page, unexpected, async (_, root) => {
    await delay(60);
    return join(root, 'source.mp4');
  })), { name: 'TimeoutError' });
});
