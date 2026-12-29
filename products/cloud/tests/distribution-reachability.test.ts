import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { RUNTIME_DIRECTORIES, RUNTIME_ROOT_FILES } from '../desktop/scripts/stage-app.mjs';
import { distributionFiles } from '../scripts/distribution.ts';
import { isHostedOnlyFile, serviceDependencies } from '../scripts/local-package-manifest.mjs';

const root = path.resolve(import.meta.dirname, '..');
const CODE = /\.(?:[cm]?[jt]s)$/;
const MEDIA = /\.(?:mp4|motion|gif|png|jpe?g|webp)$/i;

// Value imports only. Type stripping erases declaration-level `import type` / `export type`, but keeps
// `import { type A } from` and `export { type A } from` as (empty) imports that still load the module.
const STATIC_IMPORT = /(?:^|[\n;])[ \t]*(?:import|export)[ \t]+(?!type[ \t{])[^'";]*?[ \t]*from[ \t]*['"]([^'"]+)['"]/g;
const SIDE_EFFECT_IMPORT = /(?:^|[\n;])[ \t]*import[ \t]*['"]([^'"]+)['"]/g;
// Literal dynamic imports load on a runtime path (for example rendering). `typeof import('x')` and
// `import('x').Type` are type positions, not loads.
const DYNAMIC_IMPORT = /(?<!typeof[ \t]*)\bimport\([ \t]*['"]([^'"]+)['"][ \t]*\)(?!\.(?!then\b|catch\b|finally\b)[A-Za-z_$])/g;

interface ImportSite {
  readonly specifier: string;
  /** A dynamic import whose promise chain recovers with `.catch(...)`, so a missing package is tolerated. */
  readonly guarded: boolean;
}

function importSites(source: string): ImportSite[] {
  const sites: ImportSite[] = [];
  for (const pattern of [STATIC_IMPORT, SIDE_EFFECT_IMPORT]) {
    for (const match of source.matchAll(pattern)) sites.push({ specifier: match[1], guarded: false });
  }
  for (const match of source.matchAll(DYNAMIC_IMPORT)) {
    const rest = source.slice(match.index + match[0].length);
    const statement = rest.slice(0, rest.search(/;|$/));
    sites.push({ specifier: match[1], guarded: /\.catch\(/.test(statement) });
  }
  return sites;
}

function valueImports(source: string): string[] {
  return importSites(source).map(site => site.specifier).filter(specifier => /^\.{1,2}\//.test(specifier));
}

/** The npm package a bare specifier loads, or `undefined` for relative and Node built-in specifiers. */
function packageName(specifier: string): string | undefined {
  if (/^\.{1,2}\//.test(specifier) || specifier.startsWith('node:') || isBuiltin(specifier)) return undefined;
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

// Edges that only run from a source checkout. Packaging (`npm run package:*`) builds from the
// repository and loads the full check suite and the game template publisher lazily.
const SOURCE_CHECKOUT_ONLY_EDGES = new Set([
  'scripts/package.ts -> scripts/check.ts',
  'scripts/package.ts -> scripts/game-template-publication.ts',
]);

/**
 * Follows value imports from every entry. Returns reachable modules, reachable imports whose target is
 * not shipped, and the npm packages reachable modules load without a recovery guard.
 */
async function followImports(shipped: ReadonlySet<string>, entries: readonly string[]) {
  const reachable = new Set<string>();
  const missing = new Set<string>();
  const packages = new Map<string, string>();
  const queue = [...entries];
  while (queue.length) {
    const file = queue.pop()!;
    if (reachable.has(file)) continue;
    reachable.add(file);
    const source = await readFile(path.join(root, file), 'utf8');
    for (const { specifier, guarded } of importSites(source)) {
      const name = packageName(specifier);
      if (name !== undefined) {
        if (!guarded && !packages.has(name)) packages.set(name, file);
        continue;
      }
      if (!/^\.{1,2}\//.test(specifier)) continue;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
      // Generated or optional files that do not exist in the checkout are covered by their own checks.
      if (!existsSync(path.join(root, target))) continue;
      const edge = `${file} -> ${target}`;
      // Source-checkout-only edges are neither required nor followed, even where the target is staged.
      if (SOURCE_CHECKOUT_ONLY_EDGES.has(edge)) continue;
      if (!shipped.has(target)) {
        missing.add(edge);
      } else if (CODE.test(target)) {
        queue.push(target);
      }
    }
  }
  return { reachable, missing: [...missing].sort(), packages };
}

/**
 * Root-level files, scripts and Skill helpers are the ways an installed app or Agent starts code.
 * Shipped `tracking/` modules are a library that browser and Node hosts load on their own.
 */
function entryFiles(shipped: Iterable<string>) {
  return [...shipped].filter(file => CODE.test(file) && !file.endsWith('.d.ts')
    && (!file.includes('/') || /^(?:scripts|skills|tracking)\//.test(file)));
}

async function desktopStagedFiles() {
  const files = new Set<string>();
  for (const file of RUNTIME_ROOT_FILES) if (existsSync(path.join(root, file))) files.add(file);
  async function walk(directory: string) {
    for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) {
      // Mirrors stageDesktopApp's copy filter.
      if (['node_modules', '.git', '__tests__'].includes(entry.name)) continue;
      const file = `${directory}/${entry.name}`;
      if (entry.isDirectory()) await walk(file);
      else if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name) && !isHostedOnlyFile(file)) files.add(file);
    }
  }
  for (const directory of RUNTIME_DIRECTORIES) if (existsSync(path.join(root, directory))) await walk(directory);
  return files;
}

describe('packaged runtime import closure', () => {
  for (const profile of ['phase1', 'legacy', 'opendesign']) {
    it(`ships every module reachable from the ${profile} distribution entries`, async () => {
      const shipped = new Set(await distributionFiles(profile, file => !MEDIA.test(file)));
      const entries = entryFiles(shipped);
      for (const entry of ['mcp.ts', 'server.ts', 'preview.ts']) assert.ok(entries.includes(entry), `${entry} is an entry`);
      const { reachable, missing } = await followImports(shipped, entries);
      assert.ok(reachable.has('game-projects.ts') && reachable.has('gateway/super-agent.ts'), 'the local server graph is followed');
      assert.deepEqual(missing, [], 'reachable imports missing from the distribution list');
    });
  }

  it('loads only dependencies the local package keeps from the MCP, server and preview runtime', async () => {
    const shipped = new Set(await distributionFiles('phase1', file => !MEDIA.test(file)));
    const { reachable, packages } = await followImports(shipped, ['mcp.ts', 'server.ts', 'preview.ts']);
    assert.ok(reachable.has('src/workers/render-env.ts'), 'the render path loaded on demand is followed');
    const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
    const kept = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.optionalDependencies ?? {})]
      .filter(name => !serviceDependencies.includes(name)));
    const dropped = [...packages].filter(([name]) => !kept.has(name)).map(([name, file]) => `${file} -> ${name}`).sort();
    assert.deepEqual(dropped, [], 'packages loaded without a recovery guard but absent from the local package');
  });

  it('stages every module reachable from the desktop app-server entries', async () => {
    const staged = await desktopStagedFiles();
    // The sidecar starts server.ts and Agents start mcp.ts and the installed scripts (for example the
    // onboarding installer named by `.codex-plugin`). `scripts/` is copied whole, including source-checkout
    // tooling, so the scripts that the npm package ships are the desktop's script entries.
    const shippedScripts = new Set(await distributionFiles('phase1', file => file.startsWith('scripts/')));
    const entries = [...staged].filter(file => CODE.test(file)
      && ((RUNTIME_ROOT_FILES as readonly string[]).includes(file) || /^(?:skills|tracking)\//.test(file) || shippedScripts.has(file)));
    const { reachable, missing } = await followImports(staged, entries);
    assert.ok(reachable.has('mcp.ts') && reachable.has('server.ts') && reachable.has('scripts/install-onboarding.mjs'));
    // Data files the template presentation and the onboarding script read at runtime (not imports, so
    // listed explicitly), including the installation contract the onboarding Skill links to.
    const dataFiles = ['mcp-ui/template-recommendations/manifest.json', 'mcp-ui/template-recommendations/project-previews/manifest.json', 'docs/install.md'];
    for (const file of dataFiles) {
      assert.ok(staged.has(file), `${file} is staged`);
    }
    assert.deepEqual(missing, [], 'reachable imports missing from desktop/scripts/stage-app.mjs');
  });

  it('follows inline type imports, which still load their module, and literal dynamic imports', () => {
    assert.deepEqual(valueImports([
      "import type { A } from './a.ts';",
      "import { type B, type C } from './b.ts';",
      "export type { D } from './d.ts';",
      "import { e, type F } from './e.ts';",
      "export { g } from './g.ts';",
      "export { type K } from './k.ts';",
      "import './h.ts';",
      "const { i } = await import('./i.ts');",
      'import {\n  j,\n  l,\n} from "./j.ts";',
      "type M = typeof import('./m.ts');",
      "let n: import('./n.ts').N;",
    ].join('\n')), ['./b.ts', './e.ts', './g.ts', './k.ts', './j.ts', './h.ts', './i.ts']);
  });

  it('treats a dynamic import that recovers with .catch as optional', () => {
    const sites = importSites([
      "const optional = import('sharp')\n  .then(mod => mod.default)\n  .catch(() => null);",
      "const { required } = await import('zod');",
      "import { value } from 'pg';",
    ].join('\n'));
    assert.deepEqual(sites.map(site => [packageName(site.specifier), site.guarded]), [['pg', false], ['sharp', true], ['zod', false]]);
  });
});
