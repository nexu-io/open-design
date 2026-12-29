import { runCommand } from '../child-processes.ts';
import { existsSync } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, realpath, rm, statfs } from 'node:fs/promises';
import path from 'node:path';
import manifest from '../../scripts/local-h3/h3-ncnn.json' with { type: 'json' };
import { downloadH3Artifact, H3NetworkError, regularFile } from './h3-download.ts';
import { hasH3NcnnWeights } from './h3-ncnn.ts';

export const totalH3NcnnWeightBytes = manifest.files.reduce((sum, file) => sum + file.size, 0);

function releaseForHost() {
  if (process.platform === 'darwin') return manifest.release.darwin;
  if (process.platform === 'linux' && process.arch === 'x64') return manifest.release.linux;
  if (process.platform === 'win32' && process.arch === 'x64') return manifest.release.win32;
  throw new Error(`No prebuilt h3-ncnn-vulkan package for ${process.platform}/${process.arch}.`);
}

async function extractZip(zipPath: string, destDir: string, signal: AbortSignal): Promise<void> {
  if (process.platform === 'win32') {
    await runCommand('tar', ['-xf', zipPath, '-C', destDir], { signal, timeout: 60_000 });
    return;
  }
  await runCommand('unzip', ['-o', '-q', zipPath, '-d', destDir], { signal, timeout: 60_000 });
}

export async function prepareH3NcnnBinary(
  installDir: string,
  signal: AbortSignal,
  progress: (bytes: number) => void,
  log: (line: string) => void = () => undefined,
): Promise<string> {
  const binDir = path.join(installDir, 'h3-ncnn');
  const exeName = process.platform === 'win32' ? 'h3-ncnn-vulkan.exe' : 'h3-ncnn-vulkan';
  const targetBin = path.join(binDir, exeName);
  if (existsSync(targetBin)) {
    return targetBin;
  }

  const pkg = releaseForHost();
  await mkdir(binDir, { recursive: true, mode: 0o700 });
  const zipPath = path.join(binDir, `h3-ncnn-vulkan-${manifest.release.version}.zip`);
  log(`Downloading portable h3-ncnn-vulkan ${manifest.release.version} (SHA-256 verified)...`);
  await downloadH3Artifact(zipPath, { url: pkg.url, size: pkg.size, sha256: pkg.sha256 }, signal, progress);

  log('Extracting h3-ncnn-vulkan binary...');
  await extractZip(zipPath, binDir, signal);
  const extractedBin = path.join(binDir, ...pkg.binary.split('/'));
  if (!existsSync(extractedBin)) {
    throw new Error('Extracted archive did not contain h3-ncnn-vulkan binary.');
  }
  if (extractedBin !== targetBin) {
    await copyFile(extractedBin, targetBin);
  }
  if (process.platform !== 'win32') {
    await chmod(targetBin, 0o755);
  }
  await rm(zipPath, { force: true }).catch(() => undefined);
  return targetBin;
}

export async function prepareH3NcnnWeights(
  installDir: string,
  selected: string | undefined,
  mirror: boolean,
  signal: AbortSignal,
  progress: (bytes: number) => void,
  log: (line: string) => void = () => undefined,
): Promise<string> {
  const defaultRoot = path.join(installDir, 'models', 'h3-ncnn');
  let root = selected ?? defaultRoot;
  if (!path.isAbsolute(root) || /[;\r\n]/.test(root)) {
    throw new Error('Invalid model folder');
  }

  // If the user picked the inner `.../h3` folder directly, normalize to its parent root.
  if (path.basename(root) === 'h3' && existsSync(path.join(root, 'processor', 'vocab.txt'))) {
    root = path.dirname(root);
  }
  if (root === defaultRoot) {
    await mkdir(root, { recursive: true });
  }
  const directory = await realpath(root);
  if (/[;\r\n]/.test(directory) || !(await lstat(directory)).isDirectory()) {
    throw new Error('Select a local model folder');
  }

  const modelDir = path.join(directory, 'h3');
  if (hasH3NcnnWeights(modelDir)) {
    progress(totalH3NcnnWeightBytes);
    log(`Verified existing h3-ncnn-vulkan weights in ${modelDir}.`);
    return modelDir;
  }

  // Pre-create subdirectories & compute remaining bytes for disk-space preflight
  const dirs = new Set<string>();
  let remaining = 0;
  for (const file of manifest.files) {
    signal.throwIfAborted();
    let dir = directory;
    for (const segment of file.path.split('/').slice(0, -1)) {
      dir = path.join(dir, segment);
      if (dirs.has(dir)) continue;
      await mkdir(dir).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'EEXIST') throw err;
      });
      if (!(await lstat(dir)).isDirectory()) throw new Error('Unsafe h3-ncnn directory');
      dirs.add(dir);
    }
    const target = path.join(directory, file.path);
    const existing = await regularFile(target);
    const partial = await regularFile(target + '.part');
    if (existing?.size !== file.size) {
      const resumable = partial && partial.size <= file.size ? partial.size : 0;
      remaining += file.size - resumable;
    }
  }

  const disk = await statfs(directory);
  if (remaining && disk.bavail * disk.bsize < remaining + 1024 ** 3) {
    throw Object.assign(new Error('Insufficient space for h3-ncnn-vulkan BF16 weights'), { code: 'ENOSPC' });
  }

  log(`Downloading & verifying ${manifest.files.length} h3-ncnn-vulkan BF16 files (SHA-256)...`);
  let done = 0;
  for (const item of manifest.files) {
    signal.throwIfAborted();
    const target = path.join(directory, item.path);
    const url = `https://huggingface.co/${manifest.repo}/resolve/${manifest.revision}/${item.path}`;
    const get = (u: string) =>
      downloadH3Artifact(target, { ...item, url: u }, signal, (n) => progress(done + n));
    if (mirror) {
      try {
        await get(url.replace('huggingface.co', 'hf-mirror.com'));
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof H3NetworkError)) throw error;
        log(`hf-mirror.com: ${error.message}. Retrying ${item.path} from huggingface.co.`);
        await get(url);
      }
    } else {
      await get(url);
    }
    done += item.size;
    progress(done);
  }

  return modelDir;
}
