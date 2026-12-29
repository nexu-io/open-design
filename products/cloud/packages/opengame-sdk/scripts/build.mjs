#!/usr/bin/env node
/**
 * Multi-format builder for `@opendesignai/game-sdk`:
 * - ESM (`dist/*.mjs`) + CJS (`dist/*.cjs`) targeting ES2019 (Cocos 3.x / Laya 3.x / Vite / Node)
 * - Single-file UMD/IIFE (`dist/umd/opengame-sdk.min.js`) for Cocos 2.x / Laya 2.x / `<script>`
 * - Self-contained CLI (`dist/cli.mjs`) bundling `shared/game-sdk/lint.ts` + vendored Acorn
 * - TypeScript declarations (`dist/**\/*.d.ts`) via `tsc -p tsconfig.build.json`
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(pkgDir, '..', '..');
const distDir = path.join(pkgDir, 'dist');

const ENTRY_POINTS = {
  index: 'src/index.ts',
  core: 'src/core/index.ts',
  ads: 'src/modules/ads/index.ts',
  storage: 'src/modules/storage.ts',
  device: 'src/modules/device.ts',
  share: 'src/modules/share.ts',
  ui: 'src/modules/ui.ts',
  engagement: 'src/modules/engagement.ts',
  analytics: 'src/modules/analytics/index.ts',
  bridges: 'src/bridges/index.ts',
  mock: 'src/mock.ts',
  'presets/minigame': 'src/presets/minigame.ts',
  'engines/cocos': 'src/engines/cocos.ts',
  'engines/laya': 'src/engines/laya.ts',
};

const resolvedEntries = Object.fromEntries(
  Object.entries(ENTRY_POINTS).map(([out, rel]) => [out, path.join(pkgDir, rel)]),
);

await fs.rm(distDir, { recursive: true, force: true });
await fs.mkdir(path.join(distDir, 'umd'), { recursive: true });

// 1. ESM & CJS bundles for every subpath export
await Promise.all([
  build({
    entryPoints: resolvedEntries,
    outdir: distDir,
    bundle: true,
    format: 'esm',
    target: 'es2019',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    outExtension: { '.js': '.mjs' },
    sourcemap: false,
    minify: false,
    treeShaking: true,
  }),
  build({
    entryPoints: resolvedEntries,
    outdir: distDir,
    bundle: true,
    format: 'cjs',
    target: 'es2019',
    platform: 'neutral',
    mainFields: ['main', 'module'],
    outExtension: { '.js': '.cjs' },
    sourcemap: false,
    minify: false,
    treeShaking: true,
  }),
]);

// 2. Single-file minified IIFE/UMD bundle for Cocos 2.x / Laya 2.x / <script>
await build({
  entryPoints: [path.join(pkgDir, 'src/umd.ts')],
  outfile: path.join(distDir, 'umd/opengame-sdk.min.js'),
  bundle: true,
  format: 'iife',
  globalName: 'OpenGameSdkBundle',
  target: 'es2019',
  platform: 'browser',
  minify: true,
  treeShaking: true,
});

// 3. Self-contained CLI bundle (`opengame-sdk check` / `init`)
await build({
  entryPoints: [path.join(pkgDir, 'bin/cli.ts')],
  outfile: path.join(distDir, 'cli.mjs'),
  bundle: true,
  format: 'esm',
  target: 'node20',
  platform: 'node',
  banner: { js: '#!/usr/bin/env node' },
  minify: false,
  treeShaking: true,
});
await fs.chmod(path.join(distDir, 'cli.mjs'), 0o755);

// 4. Emit .d.ts declarations
const tscBin = path.join(repoRoot, 'node_modules', '.bin', 'tsc');
execFileSync(tscBin, ['-p', path.join(pkgDir, 'tsconfig.build.json')], {
  cwd: pkgDir,
  stdio: 'inherit',
});

// 5. Measure tree-shaken facade size & key bundle gzip metrics
const facadeProbe = await build({
  stdin: {
    contents: `import { sdk, getOrCreateGameBridge } from './src/facade.ts'; export { sdk, getOrCreateGameBridge };`,
    resolveDir: pkgDir,
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'esm',
  target: 'es2019',
  minify: true,
  treeShaking: true,
});
const facadeMinBytes = facadeProbe.outputFiles[0].contents;
const facadeGzipKb = (gzipSync(facadeMinBytes).length / 1024).toFixed(2);

const minigameProbe = await build({
  stdin: {
    contents: `import { installMiniGameBridge } from './src/presets/minigame.ts'; export { installMiniGameBridge };`,
    resolveDir: pkgDir,
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'esm',
  target: 'es2019',
  minify: true,
  treeShaking: true,
});
const minigameGzipKb = (gzipSync(minigameProbe.outputFiles[0].contents).length / 1024).toFixed(2);

const umdBytes = await fs.readFile(path.join(distDir, 'umd/opengame-sdk.min.js'));
const umdGzipKb = (gzipSync(umdBytes).length / 1024).toFixed(2);

console.log(`[@opendesignai/game-sdk build] Done.`);
console.log(`  - Core Host-First facade (minified + gzip): ${facadeGzipKb} KB`);
console.log(`  - MiniGame preset (minified + gzip):        ${minigameGzipKb} KB`);
console.log(`  - UMD single-file (minified + gzip):        ${umdGzipKb} KB`);
