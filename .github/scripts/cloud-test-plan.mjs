// Prints which tests to run, as job outputs. With a base commit, that is the tests that can reach a changed file
// through imports, or through a path in quotes. A push to next runs everything, so a missed link shows up there.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = 'products/cloud/';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1e9 }).split('\0').filter(Boolean);
/** The first match counts. A small change has few files per suite, so it starts few jobs. */
const suites = {
  // These read the Studio bundle, or check less without it. Only their job spends a minute building it.
  'runtime-build': { match: /^tests\/(cloud\/studio-first-screen|design-mcp|editor-urls|game-asset-manifest-and-preservation|html-community-detail-browser|integration|mcp-upgrade|performance-lifecycle|product-identity|server|studio-csp-previews-browser)\.test\.(ts|mjs)$/, perJob: 11 },
  studio: { match: /^studio\/src\/.*(?<!\.browser)\.test\.tsx?$/, perJob: 180 },
  runtime: { match: /^tests\/[^/]+\.test\.(ts|mjs)$/, perJob: 54 },
  cloud: { match: /^(tests\/cloud|gateway\/cloud\/pilot)\/[^/]+\.test\.ts$/, perJob: 154 },
  'design-api': { match: /^services\/opendesign-api\/tests\/[^/]+\.test\.ts$/, perJob: 54 },
};
// These change how every test runs.
const everything = /^(\.github\/(workflows|scripts)\/(cloud-test|exit-after|split-node)[^/]*|products\/cloud\/(package(-lock)?\.json|tsconfig[^/]*\.json|\.node-version|studio\/([^/]*\.(ts|json)|src\/test-setup\.ts)|services\/opendesign-api\/[^/]*\.json)$)/;

const changed = process.argv[2] ? git('diff', '-z', '--name-only', '--no-renames', process.argv[2]) : ['.github/workflows/cloud-tests.yml'];
const inProduct = names => names.filter(file => file.startsWith(root)).map(file => file.slice(root.length));
const files = new Set(inProduct(git('ls-files', '-z', root)));
// Includes deleted files, because a test may still import one.
const targets = new Set([...files, ...inProduct(changed)]);
const foldersOf = file => { const all = []; for (let dir = path.dirname(file); dir !== '.'; dir = path.dirname(dir)) all.push(dir); return all; };
const folders = new Set([...targets].flatMap(foldersOf));

/** Imports that lead back into the product: Studio's aliases (vite.config.ts), its generated dictionaries and the local packages. */
const packages = { '@hyperframes/studio': 'studio/src', '@openmotion/observability': 'packages/observability', 'virtual:openmotion-i18n': 'studio/src/i18n' };
for (const file of files) if (/^packages\/[^/]+\/package\.json$/.test(file)) packages[JSON.parse(readFileSync(root + file, 'utf8')).name] = path.dirname(file);

const importPath = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*|\bnew URL\(\s*|\bvi\.\w+(?:<[^>]*>)?\(\s*|\bimport\.meta\.glob(?:<[^>]*>)?\(\s*\[?\s*|@import\s+)['"`]([^'"`\n?]+)/g;
const quotedPath = /['"`]([\w@.-]*(?:\/[\w@.-]+)*)\/?['"`]/g;

/** The files a file imports. A test, or the list of dictionaries, also uses the files and folders it names, from its own folder, the product or Studio. */
function uses(file) {
  const text = readFileSync(root + file, 'utf8'), folder = path.dirname(file), found = [];
  for (const [, name] of text.matchAll(importPath)) {
    const owner = Object.keys(packages).find(key => name === key || name.startsWith(`${key}/`));
    if (!owner && !name.startsWith('.')) continue;
    const base = owner ? packages[owner] + name.slice(owner.length) : path.join(folder, name.replace(/\/[^/]*(\*|\$\{).*/, ''));
    found.push([base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`, base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx')].find(target => targets.has(target))
      ?? (folders.has(base) ? `${base}/` : owner && `${packages[owner]}/`));
  }
  if (suites['runtime-build'].match.test(file)) found.push('studio/'); // They read the whole bundle.
  if (/\.test\.\w+$/.test(file) || file === 'studio/src/i18n/manifest.ts') for (const [, name] of text.matchAll(quotedPath)) for (const base of [folder, '', 'studio']) {
    const target = path.join(base, name);
    if (/\.\w+$/.test(name) && targets.has(target)) found.push(target);
    else if (/\w\/\w/.test(name) && folders.has(target)) found.push(`${target}/`);
  }
  return found.filter(Boolean);
}

function related(changed) {
  const users = new Map();
  for (const file of files) {
    if (!/\.(tsx?|mjs|js|css)$/.test(file) || /^(library|templates|web)\//.test(file)) continue;
    for (const target of uses(file)) users.set(target, [...users.get(target) ?? [], file]);
  }
  const seen = new Set(changed), queue = [...changed];
  while (queue.length) {
    const file = queue.pop(), names = [file];
    names.push(...foldersOf(file).map(dir => `${dir}/`));
    for (const user of names.flatMap(name => users.get(name) ?? [])) if (!seen.has(user)) { seen.add(user); queue.push(user); }
  }
  return seen;
}

const wanted = changed.some(file => everything.test(file)) ? files
  : related(inProduct(changed));
const jobs = [], tests = {}, taken = new Set();
for (const [suite, { match, perJob }] of Object.entries(suites)) {
  const all = [...files].filter(file => match.test(file) && !taken.has(file)), chosen = all.filter(file => wanted.has(file));
  for (const file of all) taken.add(file);
  tests[suite] = chosen.join(' ');
  const count = Math.ceil(chosen.length / perJob);
  for (let shard = 1; shard <= count; shard++) jobs.push({ suite, shard: `${shard}/${count}` });
  console.error(`${suite}: ${chosen.length} of ${all.length} files, ${count} jobs`);
}
console.log(`jobs=${JSON.stringify(jobs)}\ncount=${jobs.length}\ntests=${JSON.stringify(tests)}`);
