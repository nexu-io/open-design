// Keep this entry point usable by npm postinstall with Node built-ins only.
import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import baseline from '../../../../packages/opentv-shared/yt-dlp.json' with { type: 'json' };
import { findExecutable, pathCandidates } from '../executables.ts';
import { REPO_ROOT } from '../paths.ts';

type Asset = typeof baseline.darwin;

export function resolverAsset(platform: NodeJS.Platform, arch: string, musl = false) {
  if (arch !== 'x64' && arch !== 'arm64') return;
  if (platform === 'darwin') return baseline.darwin;
  if (platform === 'win32') return arch === 'arm64' ? baseline.win32Arm64 : baseline.win32;
  if (platform === 'linux') {
    if (musl) return arch === 'arm64' ? baseline.muslArm64 : baseline.musl;
    return arch === 'arm64' ? baseline.linuxArm64 : baseline.linux;
  }
}

function runtimeAsset() {
  const musl = process.platform === 'linux' &&
    !('glibcVersionRuntime' in (process.report.getReport() as { header: object }).header);
  return resolverAsset(process.platform, process.arch, musl);
}

function matches(bytes: Uint8Array, asset: Asset) {
  return bytes.length === asset.size && createHash('sha256').update(bytes).digest('hex') === asset.sha256;
}

async function valid(file: string, asset: Asset) {
  try {
    const info = await lstat(file);
    return info.isFile() && info.size === asset.size && await findExecutable([file]) &&
      matches(await readFile(file), asset);
  } catch {
    // fail-open: Missing or unreadable cache entries are never executed.
    return false;
  }
}

async function downloadVerified(url: string, asset: Asset, download: typeof fetch) {
  const idle = new AbortController();
  const timer = setTimeout(() => idle.abort(), 20_000);
  try {
    const signal = AbortSignal.any([idle.signal, AbortSignal.timeout(105_000)]);
    const response = await download(url, { signal });
    if (!response.ok || !response.body) throw new Error('Video resolver download failed');
    const bytes = Buffer.alloc(asset.size);
    let offset = 0;
    for await (const chunk of response.body) {
      timer.refresh();
      if (chunk.length > bytes.length - offset) throw new Error('Invalid video resolver');
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    if (offset !== asset.size || !matches(bytes, asset)) throw new Error('Invalid video resolver');
    return bytes;
  } finally {
    clearTimeout(timer);
  }
}

async function publish(file: string, data: Uint8Array, asset: Asset) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(tmp, data, { flag: 'wx', mode: 0o600 });
    await chmod(tmp, 0o700);
    await rename(tmp, file);
  } catch (err) {
    // Another process may have finished the same install on Windows.
    if (!(await valid(file, asset))) throw err;
  } finally {
    await rm(tmp, { force: true });
  }
}

export function createResolver(options: {
  asset?: Asset; bundled?: string; roots: string[];
  system: () => string[]; download: typeof fetch;
}) {
  const { asset, bundled, roots, system, download } = options;
  const files = asset && !bundled ? roots.map(root => path.join(root, baseline.version, asset.name)) : [];
  let pending: Promise<string | undefined> | undefined;

  // Capability requests must never start downloads. The signed app's executable
  // may differ from the release digest after signing and is managed by the app.
  async function find() {
    if (bundled) return findExecutable([bundled]);
    if (asset) for (const file of files) if (await valid(file, asset)) return file;
    // Reuse a local standalone executable only when it matches the pinned release.
    if (asset) for (const file of system()) if (await valid(file, asset)) return file;
    return undefined;
  }

  async function prepare() {
    const existing = await find();
    if (existing || !asset || !files.length) return existing;
    const url = 'https://github.com/yt-dlp/yt-dlp/releases/download/' + baseline.version + '/' + asset.name;
    const bytes = await downloadVerified(url, asset, download);
    for (const file of files) {
      try {
        await publish(file, bytes, asset);
        return file;
      } catch (err) {
        // In read-only deployments try the service user's private directory.
        if (file === files.at(-1)) throw err;
      }
    }
  }

  return {
    find,
    autoSetup: files.length > 0,
    ensure() {
      pending ??= prepare().finally(() => { pending = undefined; });
      return pending;
    },
  };
}

function defaultResolver() {
  const packaged = import.meta.url.endsWith('.mjs');
  const asset = packaged ? undefined : runtimeAsset();
  const platform = process.platform;
  const bundled = packaged && (platform === 'darwin' || platform === 'win32' || platform === 'linux')
    ? path.join(REPO_ROOT, 'resolver', baseline[platform].name) : undefined;
  return createResolver({
    asset, bundled,
    roots: [path.join(REPO_ROOT, 'node_modules', '.cache', 'opentv'), path.join(homedir(), '.opentv', 'tools')],
    system: () => [...pathCandidates(['yt-dlp', 'yt-dlp.exe']), '/opt/homebrew/bin/yt-dlp', '/usr/local/bin/yt-dlp'],
    download: globalThis.fetch,
  });
}

export const resolver = defaultResolver();
