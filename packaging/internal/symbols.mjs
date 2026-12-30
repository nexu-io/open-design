import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const adapter = 'node_modules/@open-design/desktop-adapters/dist/telemetry/';
const catalog = adapter + 'build-frames.js';
const modules = [
  ['dist', 'apps/desktop'],
  ...['bridge-contract', 'desktop-core', 'desktop-adapters'].map(name => ['node_modules/@open-design/' + name + '/dist', 'packages/' + name]),
];

function debugId(script, js, map) {
  const bytes = createHash('sha256').update(JSON.stringify([script, js, map])).digest();
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return [0, 4, 6, 8, 10].map((start, i) => bytes.toString('hex', start, [4, 6, 8, 10, 16][i])).join('-');
}

// Staging modifies only the package copy. Export later checks the exact same
// bytes against the original compiler output before writing private files.
export function indexScripts(root, app, output) {
  const scripts = {};
  for (const [prefix, owner] of modules) {
    for (const rel of readdirSync(join(app, prefix), { recursive: true }).sort()) {
      if (!rel.endsWith('.js')) continue;
      const script = prefix + '/' + rel.split(sep).join('/');
      if (script === 'dist/cloud-build.js' || script === catalog || script === adapter + 'build-destination.js') continue;
      if (!/^[a-zA-Z0-9_@./-]+$/.test(script)) throw Error('Unexpected script name');
      const file = join(root, owner, 'dist', rel);
      const js = readFileSync(file, 'utf8');
      const map = JSON.parse(readFileSync(file + '.map', 'utf8'));
      const bundle = owner === 'apps/desktop' && rel.split(sep).join('/') === 'ui/workbench.js';
      if (map.version !== 3 || !map.mappings) throw Error('Unexpected compiler map');
      if (bundle) {
        // The renderer workbench is an esbuild bundle with many sources; keep its
        // compiler-supplied sourcesContent but normalize paths to the repository.
        if ((map.file !== undefined && map.file !== basename(file)) || !Array.isArray(map.sources) ||
            !Array.isArray(map.sourcesContent) || map.sources.length === 0 ||
            map.sources.length !== map.sourcesContent.length) {
          throw Error('Unexpected compiler map');
        }
        let entry = false;
        map.sources = map.sources.map((item, index) => {
          if (typeof item !== 'string' || typeof map.sourcesContent[index] !== 'string') {
            throw Error('Unexpected compiler map');
          }
          const source = relative(root, resolve(dirname(file), item)).split(sep).join('/');
          if (source === '..' || source.startsWith('../')) throw Error('Unexpected compiler map');
          if (source === 'apps/desktop/ui/main.tsx') entry = true;
          return source;
        });
        if (!entry) throw Error('Unexpected compiler map');
      } else {
        const source = join(root, owner, 'src', rel.slice(0, -3) + '.ts');
        if (map.file !== basename(file) || map.sources.length !== 1 ||
            resolve(dirname(file), map.sources[0]) !== source) {
          throw Error('Unexpected compiler map');
        }
        map.sources = [relative(root, source).split(sep).join('/')];
        map.sourcesContent = [readFileSync(source, 'utf8')];
      }
      const id = debugId(script, js, map);
      const stamped = js + '\n//# debugId=' + id + '\n';
      const staged = join(app, script);
      if (readFileSync(staged, 'utf8') !== (output ? stamped : js)) throw Error('Mismatched packaged script');
      // Only static identifiers present in our own JS can become function labels.
      const names = new Set();
      for (const match of js.matchAll(/(?:\bfunction\s+|^\s*(?:async\s+)?)([A-Za-z_$][\w$]{0,79})\s*\(/gm)) names.add(match[1]);
      scripts[script] = { id, names: [...names] };
      if (!output) writeFileSync(staged, stamped);
      else {
        const dest = join(output, owner, 'dist', rel);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, stamped, { flag: 'wx' });
        writeFileSync(dest + '.map', JSON.stringify({ ...map, debug_id: id }), { flag: 'wx' });
      }
    }
  }
  const manifest = 'export const scripts = ' + JSON.stringify(scripts) + ';\n';
  if (!output) writeFileSync(join(app, catalog), manifest);
  else if (readFileSync(join(app, catalog), 'utf8') !== manifest) throw Error('Mismatched Debug IDs');
}

export const mapDirectory = 'desktop-symbols';
const root = resolve(import.meta.dirname, '../..');

// A case-insensitive volume can preserve the caller's spelling in a real path.
// Compare the actual directories, including the destination parent itself.
function contains(parent, child) {
  const expected = statSync(parent, { bigint: true });
  for (let path = realpathSync(child); ; path = dirname(path)) {
    const current = statSync(path, { bigint: true });
    if (current.dev === expected.dev && current.ino === expected.ino) return true;
    if (dirname(path) === path) return false;
  }
}

export function createMapDirectory(app, temp) {
  const base = realpathSync(temp);
  const output = join(base, mapDirectory);
  if (contains(root, base) || contains(app, base) || (existsSync(output) && contains(output, app)))
    throw Error('Private maps require a separate runner temp directory');
  mkdirSync(output, { mode: 0o700 }); // Never reuse a previous export.
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = realpathSync(process.argv[2]);
  indexScripts(root, app, createMapDirectory(app, process.argv[3]));
}
