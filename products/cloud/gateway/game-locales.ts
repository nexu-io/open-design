import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ServerResponse } from 'node:http';

const directory = 'packages/game/locale-assets';
const name = /^[a-f0-9]{64}\.json$/;
const localeHeaders = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'public, max-age=31536000, immutable',
  'X-Content-Type-Options': 'nosniff',
};

async function regularFile(path: string) {
  if (!(await lstat(path)).isFile()) throw new Error('Expected a regular Game locale file');
  return readFile(path);
}

// Only files from this build are public. Never serve a leftover digest from an older build.
async function manifest(root: string) {
  const data = await regularFile(resolve(root, directory, 'manifest.json'));
  const { assets } = JSON.parse(data.toString('utf8'));
  if (!Array.isArray(assets)) throw new Error('Missing Game locale assets');
  const files = new Map<string, number>();
  for (const asset of assets) {
    if (typeof asset?.file !== 'string' || !name.test(asset.file) || asset.file !== asset.sha256 + '.json'
      || !Number.isSafeInteger(asset.bytes) || asset.bytes <= 0) throw new Error('Invalid Game locale manifest');
    files.set(asset.file, asset.bytes);
  }
  return files;
}

export async function gameLocaleFiles(root: string) {
  const files = await manifest(root);
  return ['manifest.json', ...files.keys()].map(file => directory + '/' + file);
}

export async function readGameLocale(file: string, root = resolve(import.meta.dirname, '..')) {
  if (!name.test(file)) return null;
  try {
    const size = (await manifest(root)).get(file);
    if (size === undefined) return null;
    const data = await regularFile(resolve(root, directory, file));
    if (data.length !== size || createHash('sha256').update(data).digest('hex') + '.json' !== file) return null;
    return { data, headers: localeHeaders };
  } catch {
    // fail-open: A missing or incomplete release leaves the client on its offline dictionary.
    return null;
  }
}

export async function gameLocaleHttp(res: ServerResponse, file: string, root: string) {
  const asset = await readGameLocale(file, root);
  if (asset) res.writeHead(200, asset.headers);
  else res.writeHead(404, { 'Cache-Control': 'no-store' });
  res.end(asset?.data);
  return true;
}
