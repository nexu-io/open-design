import { existsSync } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { frameDigest } from './inventory.ts';

export async function retainFrame(source: string, output: string, revision: string) {
  const frames = join(output, 'frames');
  await mkdir(frames, { recursive: true });
  if (!(await lstat(frames)).isDirectory()) throw Error('Invalid frames directory');
  const retained = join(frames, revision);
  // describeHosted rechecks retained bytes, including those from earlier runs.
  if (existsSync(retained)) return;

  // Keep incomplete copies outside the upload tree, even if the runner is killed.
  const stage = await mkdtemp(join(dirname(output), '.frame-build-'));
  try {
    const copy = join(stage, 'frame');
    await cp(source, copy, { recursive: true });
    if ((await frameDigest(copy)).revision !== revision) throw Error('Frame digest mismatch');
    await rename(copy, retained);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
