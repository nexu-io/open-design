import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

type Files = Record<string, string>;

async function inventory(root: string, allowVite = false): Promise<Files> {
  if (!(await lstat(root)).isDirectory()) throw Error('Expected a real directory');
  const paths: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true, recursive: true })) {
    const path = relative(root, join(entry.parentPath, entry.name)).split(sep).join('/');
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.') && !(allowVite && path === '.vite')) {
        throw Error('Unsupported hosted directory: ' + path);
      }
      continue;
    }
    if (!entry.isFile() || path.length > 512 || /\.map(?:\/|$)/i.test(path)
      || !/^(?:\.vite\/(?:design|manifest)\.json|(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.[a-zA-Z0-9]+)$/.test(path)) {
      throw Error('Unsupported hosted file: ' + path);
    }
    paths.push(path);
  }
  const files: Files = {};
  for (const path of paths.sort()) {
    files[path] = createHash('sha256').update(await readFile(join(root, path))).digest('hex');
  }
  return files;
}

export async function frameDigest(root: string) {
  const files = await inventory(root);
  if (!files['index.html'] || Object.keys(files).some(path => path.startsWith('.'))) {
    throw Error('Invalid workbench document tree');
  }
  const hash = createHash('sha256');
  for (const [path, digest] of Object.entries(files)) hash.update(path).update('\0').update(digest).update('\0');
  return { revision: hash.digest('hex'), files };
}

export async function describeHosted(root: string, source: string) {
  if (!/^[0-9a-f]{40}$/.test(source)) throw Error('Expected a full source SHA');
  const dist = join(root, 'dist');
  const files = await inventory(dist, true);
  const read = (file: string) => readFile(join(dist, file), 'utf8');
  const { revision } = JSON.parse(await read('frame-release.json'));
  if (typeof revision !== 'string' || !/^[0-9a-f]{64}$/.test(revision)
    || !(await read('App.js')).includes(revision)) throw Error('App does not bind the frame');
  if (!(await lstat(join(root, 'frames'))).isDirectory()) throw Error('Invalid frames directory');
  const frame = await frameDigest(join(root, 'frames', revision));
  if (frame.revision !== revision) throw Error('Frame digest mismatch');
  const { manifest, shared } = JSON.parse(await read('.vite/design.json'));
  const chunks: Record<string, { isEntry?: boolean; file?: string }> = JSON.parse(await read('.vite/manifest.json'));
  if (manifest?.name !== 'design' || manifest.od?.app?.mount?.expose !== './App'
    || JSON.stringify(manifest) !== JSON.stringify(JSON.parse(await read('open-design.json')))
    || !Object.values(chunks).some(entry => entry.isEntry && entry.file === 'App.js')
    || !['react', 'react-dom/client', '@opendesignai/contracts', '@opendesignai/shell-sdk']
      .every(key => typeof shared?.[key] === 'string' && shared[key].trim())) {
    throw Error('Invalid hosted product metadata');
  }
  return { schema: 1, source, entry: 'App.js', shared, files, frame };
}
