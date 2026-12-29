/**
 * Standalone CLI for `@opendesignai/game-sdk` (`npx @opendesignai/game-sdk check` / `init`).
 * Lives outside `src/` so `packages/opengame-sdk/src/**` remains 100% zero-Node-builtin.
 * Bundled into a self-contained `dist/cli.mjs` by `scripts/build.mjs`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { lintGameAds } from '../../../shared/game-sdk/lint.ts';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'library', 'temp', 'local', 'profiles']);
const SOURCE_EXTS = new Set(['.js', '.mjs', '.cjs']);

async function collectFiles(rootDir: string, currentDir: string, out: Map<string, string>): Promise<void> {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.') && entry.name !== '.well-known') continue;
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await collectFiles(rootDir, full, out);
      continue;
    }
    const ext = path.extname(entry.name).toLowerCase();
    if (!SOURCE_EXTS.has(ext)) continue;
    const rel = path.relative(rootDir, full).split(path.sep).join('/');
    try {
      out.set(rel, await fs.readFile(full, 'utf8'));
    } catch {
      // Ignore unreadable files.
    }
  }
}

async function readOptionalText(filePath: string): Promise<string | undefined> {
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return undefined;
  }
}

async function runCheck(args: string[]): Promise<number> {
  let dir = '.';
  let target: 'default' | 'portal' = 'default';
  let jsonOutput = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--json') {
      jsonOutput = true;
    } else if (arg === '--target' && args[i + 1]) {
      const val = args[i + 1];
      if (val === 'portal' || val === 'default') target = val;
      i += 1;
    } else if (arg.startsWith('--target=')) {
      const val = arg.slice('--target='.length);
      if (val === 'portal' || val === 'default') target = val;
    } else if (!arg.startsWith('-')) {
      dir = arg;
    }
  }

  const rootDir = path.resolve(process.cwd(), dir);
  const moduleSources = new Map<string, string>();
  await collectFiles(rootDir, rootDir, moduleSources);

  const indexHtml = await readOptionalText(path.join(rootDir, 'index.html'));
  const rawGameJson = await readOptionalText(path.join(rootDir, 'game.json'));
  let manifest: Record<string, unknown> | null = null;
  if (rawGameJson) {
    try {
      const parsed = JSON.parse(rawGameJson);
      if (parsed && typeof parsed === 'object') manifest = parsed as Record<string, unknown>;
    } catch {
      // Malformed game.json handled gracefully.
    }
  }

  const result = lintGameAds({ moduleSources, indexHtml, manifest, target });

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const statusLabel = result.passed ? 'PASSED' : 'FAILED';
    console.log(`[@opendesignai/game-sdk check] ${statusLabel} (${moduleSources.size} JS file(s) scanned, target=${target})`);
    for (const d of result.diagnostics) {
      console.log(`  [${d.severity.toUpperCase()}] ${d.code} ${d.path}:${d.line} — ${d.message}`);
      console.log(`    Fix: ${d.fix}`);
    }
    if (result.diagnostics.length === 0) {
      console.log('  No SDK or ad compliance issues found.');
    }
  }

  return result.passed ? 0 : 1;
}

function printInitTemplate(engine: string): void {
  const templates: Record<string, string> = {
    web: `// Web / Vite / Three.js / Phaser
import { sdk } from '@opendesignai/game-sdk';

await sdk.init?.();
sdk.lifecycle.firstFrameReady();
sdk.lifecycle.ready();

const res = await sdk.ads.showRewarded('revive');
if (res.rewarded === true) {
  // Grant revive exactly once
}`,
    cocos: `// Cocos Creator 3.x
import { director, game } from 'cc';
import { getOrCreateGameBridge } from '@opendesignai/game-sdk';
import { bindCocosEngine } from '@opendesignai/game-sdk/cocos';

export const sdk = getOrCreateGameBridge();
bindCocosEngine(sdk, {
  director,
  game,
  setMuted: (muted) => {
    // Toggle your AudioSource / AudioManager mute state
  },
});`,
    laya: `// LayaAir 3.x
import { Laya } from 'Laya';
import { getOrCreateGameBridge } from '@opendesignai/game-sdk';
import { bindLayaEngine } from '@opendesignai/game-sdk/laya';

export const sdk = getOrCreateGameBridge();
bindLayaEngine(sdk, { Laya });`,
    cocos2: `// Cocos Creator 2.x (Plugin Script)
// 1. Copy node_modules/@opendesignai/game-sdk/dist/umd/opengame-sdk.min.js into assets/plugins/
//    and check "Import As Plugin" in the Inspector.
// 2. Copy node_modules/@opendesignai/game-sdk/dist/types-only.d.ts into your typings folder.
// 3. Call window.OpenDesignGameSDK & window.OpenGameSdkHelpers.bindCocosEngine(...)`,
    laya2: `// LayaAir 2.x
// 1. Copy node_modules/@opendesignai/game-sdk/dist/umd/opengame-sdk.min.js into bin/libs/
//    and load it in bin/index.js before your game bundle.
// 2. Call window.OpenDesignGameSDK & window.OpenGameSdkHelpers.bindLayaEngine(...)`,
  };

  const snippet = templates[engine] ?? templates.web;
  console.log(snippet);
}

function printHelp(): void {
  console.log(`Usage: opengame-sdk <command> [options]

Commands:
  check [dir] [--target default|portal] [--json]   Run AD001-AD004 & SDK001-SDK002 compliance checks
  init [--engine web|cocos|laya|cocos2|laya2]      Print starter integration snippet for your engine
  help                                             Show this help message`);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    process.exit(0);
  }
  if (command === 'check') {
    const code = await runCheck(rest);
    process.exit(code);
  }
  if (command === 'init') {
    let engine = 'web';
    for (let i = 0; i < rest.length; i += 1) {
      if (rest[i] === '--engine' && rest[i + 1]) engine = rest[i + 1];
      else if (rest[i].startsWith('--engine=')) engine = rest[i].slice('--engine='.length);
    }
    printInitTemplate(engine);
    process.exit(0);
  }
  console.error(`Unknown command: ${command}`);
  printHelp();
  process.exit(2);
}

void main();
