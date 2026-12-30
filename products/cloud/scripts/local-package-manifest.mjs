import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runFile } from './runtime-assets.mjs';

// The source checkout includes the optional service stack. Installed local apps
// run stdio MCP and the local server, with Studio assets already built.
export const serviceDependencies = [
  '@aws-sdk/client-s3', '@aws-sdk/s3-request-presigner', '@hono/node-server', '@hyperframes/lint',
  '@powerformer-internal/pilot-sdk', '@powerformer-internal/shelf-sdk', '@powerformer/tracert', '@zumer/snapdom', 'bullmq', 'drizzle-orm', 'hono', 'ioredis',
  'ismobilejs', 'jose', 'pg', 'sharp', 'zod',
];
const serviceScripts = [
  'start:cloud', 'dev:cloud', 'test:cloud', 'typecheck:cloud', 'worker:media', 'worker:render',
  'catalog:sync', 'db:generate', 'db:migrate', 's3:init', 'templates:filmstrips',
  'test:preview-collaboration',
];

// These clips and posters belong to the hosted entitlement modal. Both Studio
// trees contain the same public assets after Vite copies its public directory.
// Motion hover excerpts only accelerate the hosted catalog. Installed clients play the source video.
const isHostedStudioMedia = file => /^studio\/(?:build|public)\/motion-hover\/[a-f0-9]{16}\.mp4$/.test(file)
  || /^studio\/(?:build|public)\/editor-assets\/epm-[^/]+\.(?:webp|jpg|webm|mp4)$/.test(file);

const hostedHostContracts = new Set([
  'shared/connect-script-protocol.ts', 'shared/desktop-auth-handoff.ts', 'shared/desktop-builtin-rules.ts',
  'shared/desktop-contract.ts', 'shared/desktop-schemas.ts', 'shared/desktop-telemetry.ts',
  'shared/engine-command-contract.ts', 'shared/signed-config.ts',
]);

// Modules under src/ that the local runtime (stdio MCP, local server, render) imports. They and their
// value imports avoid the service dependencies above; tests/distribution-reachability.test.ts checks it.
export const localRuntimeSourceFiles = [
  'packages/opentv-contracts/index.ts',
  'packages/opentv-contracts/canvas-nodes.ts',
  'packages/opentv-contracts/quote-scope.ts',
  'packages/opentv-contracts/quote-usd.ts',
  'packages/opentv-contracts/text-sanitize.ts',
  'src/auth/amr-pilot-auth-error.ts', 'src/contracts/agent-conversations.ts', 'src/contracts/auth.ts',
  'src/contracts/errors.ts', 'src/contracts/game-store.ts', 'src/contracts/pilot-turns.ts',
  'src/infra/byte-range.ts', 'src/mcp/pilot-tv-kernel.ts', 'src/mcp/pilot-tv-verifiers.ts', 'src/observability/gateway-metrics.ts',
  'src/workers/render-env.ts',
];

export const isHostedOnlyFile = file => hostedHostContracts.has(file) || isHostedStudioMedia(file);

export async function localPackageManifests(sourcePackage, sourceLock) {
  const pkg = structuredClone(sourcePackage);
  for (const name of serviceDependencies) {
    delete pkg.dependencies[name];
    delete pkg.optionalDependencies?.[name];
  }
  if (pkg.optionalDependencies && !Object.keys(pkg.optionalDependencies).length) delete pkg.optionalDependencies;
  for (const name of ['@types/pg', 'drizzle-kit', '@sentry/react', '@opendesignai/harness', 'oxlint']) delete pkg.devDependencies[name];
  for (const name of [...serviceScripts, 'lint', 'verify']) delete pkg.scripts[name];

  // npm prunes only unreachable entries, preserving dependencies shared by the
  // two runtimes, platform-specific packages, peer placement and integrities.
  const directory = await mkdtemp(path.join(tmpdir(), 'openmotion-local-lock-'));
  try {
    await writeFile(path.join(directory, 'package.json'), JSON.stringify(pkg));
    await writeFile(path.join(directory, 'package-lock.json'), JSON.stringify(sourceLock));
    const npm = process.env.npm_execpath || path.join(path.dirname(process.execPath),
      process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : '../lib/node_modules/npm/bin/npm-cli.js');
    await runFile(process.execPath, [npm, 'install', '--offline', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: directory });
    const lockfile = JSON.parse(await readFile(path.join(directory, 'package-lock.json'), 'utf8'));
    for (const [name, entry] of Object.entries(lockfile.packages)) {
      const pinned = sourceLock.packages[name];
      assert(pinned && pinned.version === entry.version && pinned.integrity === entry.integrity,
        `Local package dependency differs from the source lock: ${name}`);
    }
    return { pkg, lockfile };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
