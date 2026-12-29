import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { REPO_ROOT } from '../paths.ts';

export const bundledH3 = path.join(REPO_ROOT, 'h3', 'h3');
export const hasBundledH3 = () => process.platform === 'darwin' && existsSync(bundledH3);

export async function verifyBundledH3(signal?: AbortSignal) {
  const run = promisify(execFile);
  const options = { timeout: 10_000, signal };
  const { stderr } = await run('/usr/bin/codesign', ['-dv', '--verbose=4', process.execPath], options);
  const team = /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(stderr)?.[1];
  if (!team) throw new Error(`A signed ${BRAND.displayName} build is required for bundled h3.c`);
  await run('/usr/bin/codesign', ['--verify', '--strict', '-R',
    `=anchor apple generic and certificate leaf[subject.OU] = "${team}"`, bundledH3], options);
}

export function bundledMediaEnv(extra?: Record<string, string>) {
  return {
    ...process.env,
    H3_FFMPEG: path.join(REPO_ROOT, 'media', 'ffmpeg'),
    H3_FFPROBE: path.join(REPO_ROOT, 'media', 'ffprobe'),
    ...extra,
  };
}

const H3C_MAX_PIXELS = 768 * 1344;

export function computeH3cDimensions(
  aspectRatio?: string,
  resolution?: string,
): { width: number; height: number } {
  const isHiRes = resolution === '720p' || resolution === '1080p';
  const shortSide = isHiRes ? 704 : 480;
  const round32 = (n: number) => Math.max(256, Math.round(n / 32) * 32);

  let width: number;
  let height: number;
  switch (aspectRatio) {
    case '9:16':
      width = round32(shortSide);
      height = round32((shortSide * 16) / 9);
      break;
    case '1:1':
      width = round32(isHiRes ? 768 : 512);
      height = width;
      break;
    case '4:3':
      width = round32((shortSide * 4) / 3);
      height = round32(shortSide);
      break;
    case '3:4':
      width = round32(shortSide);
      height = round32((shortSide * 4) / 3);
      break;
    case '16:9':
    default:
      width = round32((shortSide * 16) / 9);
      height = round32(shortSide);
      break;
  }

  while (width * height > H3C_MAX_PIXELS && width > 256 && height > 256) {
    width = Math.max(256, width - 32);
    height = Math.max(256, height - 32);
  }
  return { width, height };
}
