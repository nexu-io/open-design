import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { access, mkdir, mkdtemp, readlink, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import puppeteer from 'puppeteer-core';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { bullMqJobDurationSeconds } from '../../src/observability/metrics.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { sweepStaleRenderTempDirs } from '../../src/workers/render-export.ts';
import { checkRenderSpace, createRenderRoot, dedicatedRenderTmp, measureRenderDelivery, scratchPrefix, RENDER_DELAYED, runWithRenderScratch, withRenderScratch } from '../../src/workers/render-scratch.ts';

const SILENT_LOGGER = createLogger({ level: 'error', sink: () => {} });

describe('Render worker scratch isolation', () => {
  it('removes each attempt independently on return, cancellation, timeout and failure', async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), 'render-test-'));
    try {
      let first = '';
      await withRenderScratch(base, SILENT_LOGGER, async dir => {
        first = dir;
        for (const reason of ['cancelled', 'timeout', 'failed']) {
          let second = '';
          await assert.rejects(withRenderScratch(base, SILENT_LOGGER, async other => {
            second = other;
            await writeFile(path.join(other, 'frame.jpg'), 'frame');
            throw new Error(reason);
          }), new RegExp(reason));
          await assert.rejects(access(second), { code: 'ENOENT' });
          await access(first);
        }
      });
      await assert.rejects(access(first), { code: 'ENOENT' });
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('excludes low-space and catalog yields from duration while counting success and failure once', async () => {
    let delayed = false;
    assert.equal(await measureRenderDelivery(() => runWithRenderScratch({
      name: 'export_render',
      async moveToDelayed(time, token) {
        assert.ok(time > Date.now());
        assert.equal(token, 'lease');
        delayed = true;
      },
    }, 'lease', 1, SILENT_LOGGER, async () => assert.fail('unexpected claim'), true,
    async () => ({ available: 0, used: 123, free: 999, low: true }))), RENDER_DELAYED);
    assert.equal(delayed, true);
    assert.equal(await measureRenderDelivery(async () => RENDER_DELAYED), RENDER_DELAYED);
    const samples = async () => (await bullMqJobDurationSeconds.get()).values
      .filter(v => v.labels.queue === 'render-export' && v.metricName?.endsWith('_count'))
      .map(v => [v.labels.outcome, v.value]);
    assert.deepEqual(await samples(), []);
    assert.equal(await measureRenderDelivery(async () => 'done'), 'done');
    await assert.rejects(measureRenderDelivery(async () => { throw new Error('failed'); }), /failed/);
    assert.deepEqual(await samples(), [['completed', 1], ['failed', 1]]);
  });

  it('accounts for emptyDir usage even on a larger host filesystem', { skip: process.platform !== 'linux' }, async () => {
    await withRenderScratch(os.tmpdir(), SILENT_LOGGER, async dir => {
      await writeFile(path.join(dir, 'frame.jpg'), Buffer.alloc(65536, 1));
      const space = await checkRenderSpace(dir, SILENT_LOGGER, 1024 ** 3);
      assert.ok(space.used && space.used > 0);
      assert.equal(space.low, true);
      const local = await checkRenderSpace(dir, SILENT_LOGGER);
      assert.equal(local.available, local.free);
    });
  });
});

it('reclaims recent crash residue on a dedicated pod volume but protects shared local work', async () => {
  await withRenderScratch(os.tmpdir(), SILENT_LOGGER, async base => {
    const residue = await Promise.all([scratchPrefix, 'om-worker-render-', 'om-render-', 'om-thumb-', 'om-filmstrip-', 'trailer-cover-', 'openmotion-trailer-frames-',
      'opengame-revision-', 'openmotion-game-chrome-'].map(prefix => mkdtemp(path.join(base, prefix))));
    const unrelated = await mkdtemp(path.join(base, 'other-'));
    assert.equal(await sweepStaleRenderTempDirs(base, SILENT_LOGGER), 0);
    assert.equal(await sweepStaleRenderTempDirs(base, SILENT_LOGGER, true), residue.length);
    for (const dir of residue) await assert.rejects(access(dir), { code: 'ENOENT' });
    await access(unrelated);
  });
});

it('requires the render deployment tmp emptyDir mount before bypassing the age guard', async () => {
  const mount = '55 33 8:1 /var/lib/kubelet/pods/ab-12/volumes/kubernetes.io~empty-dir/tmp /tmp rw - ext4 /dev/test rw';
  assert.equal(await dedicatedRenderTmp('render', '/tmp', SILENT_LOGGER, async () => mount), true);
  assert.equal(await dedicatedRenderTmp('api', '/tmp', SILENT_LOGGER, async () => mount), false);
  assert.equal(await dedicatedRenderTmp('render', '/shared', SILENT_LOGGER, async () => mount), false);
  assert.equal(await dedicatedRenderTmp('render', '/tmp', SILENT_LOGGER, async () => mount.replace('empty-dir', 'host-path')), false);
  assert.equal(await dedicatedRenderTmp('render', '/tmp', SILENT_LOGGER, async () => { throw new Error('unavailable'); }), false);
});

it('keeps Linux Chromium singleton sockets within 90 bytes under the worker temp mount', async () => {
  await withRenderScratch(os.tmpdir(), SILENT_LOGGER, async dir => {
    const roots = await Promise.all((['render', 'thumb', 'filmstrip'] as const).map(kind => createRenderRoot(dir, kind)));
    const temps = [...roots.map(root => path.join(root, 'tmp')), dir, path.join(dir, 'trailer-cover-XXXXXX')];
    for (const temp of temps) {
      const socket = path.posix.join('/tmp', path.basename(dir), ...path.relative(dir, temp).split(path.sep),
        'org.chromium.Chromium.XXXXXX', 'SingletonSocket');
      assert.ok(Buffer.byteLength(socket) <= 90, socket);
    }
  });
});

const chrome = runtimeEnv.source.HYPERFRAMES_BROWSER_PATH ?? '/usr/bin/google-chrome';

it('starts a real Linux Chrome with the longest nested render TMPDIR', {
  skip: process.platform !== 'linux' || !existsSync(chrome),
  timeout: 30_000,
}, async () => {
  await withRenderScratch('/tmp', SILENT_LOGGER, async dir => {
    const root = await createRenderRoot(dir, 'filmstrip');
    const tmp = path.join(root, 'tmp');
    const profile = path.join(root, 'profile');
    await mkdir(tmp);
    const browser = await puppeteer.launch({
      executablePath: chrome,
      userDataDir: profile,
      env: { PATH: runtimeEnv.source.PATH, HOME: root, TMPDIR: tmp },
      headless: true,
      pipe: true,
      timeout: 20_000,
    });
    try {
      const socket = await readlink(path.join(profile, 'SingletonSocket'));
      assert.ok(socket.startsWith(tmp + path.sep), socket);
      assert.ok(Buffer.byteLength(socket) <= 90, socket);
    } finally {
      await browser.close();
    }
  });
});
