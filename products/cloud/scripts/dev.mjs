#!/usr/bin/env node
/**
 * Unified local development entry point (`npm run dev`).
 * Always runs Studio in cloud parity mode so local UI matches the deployed cloud app.
 *
 * Modes:
 *   1. Remote cloud/test backend (default — frontend-only HMR, zero Docker required):
 *      APP_REMOTE_STUDIO_ORIGIN=https://<staging-host> in .env.local, then `npm run dev`
 *      or `npm run dev -- --target=https://<staging-host>`
 *   2. Local cloud backend + HMR (when editing cloud backend routes/DB with Docker services):
 *      `npm run dev -- --local-backend`
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RuntimeEnv } from '../shared/runtime-env.ts';
import { parseEnvFile, parseRemoteOrigin } from '../studio/remoteDevProxy.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const children = new Set();
let shuttingDown = false;

function loadLocalEnvDefaults() {
  const merged = {};
  for (const filename of ['.env.development', '.env.local', '.env.development.local']) {
    const filePath = path.join(repoRoot, filename);
    if (!existsSync(filePath)) continue;
    try {
      Object.assign(merged, parseEnvFile(readFileSync(filePath, 'utf8')));
    } catch {
      // Ignore unreadable optional env files.
    }
  }
  return merged;
}

function readArgValue(argv, flag) {
  const prefix = `${flag}=`;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith(prefix)) return arg.slice(prefix.length);
    if (arg === flag && argv[i + 1]) return argv[i + 1];
  }
  return undefined;
}

function spawnChild(command, commandArgs, options = {}) {
  const child = spawn(command, commandArgs, {
    cwd: options.cwd || repoRoot,
    env: { ...process.env, ...options.env },
    stdio: 'inherit',
    shell: process.platform === 'win32' && command.endsWith('.cmd'),
  });
  children.add(child);
  child.once('error', error => {
    console.error(`[dev] Failed to start ${options.name || command}:`, error.message);
    shutdown(1);
  });
  child.on('exit', code => {
    children.delete(child);
    if (!shuttingDown) {
      console.error(`[dev] ${options.name || command} exited with code ${code}`);
      shutdown(code ?? 1);
    }
  });
  return child;
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      // Ignore already exited child.
    }
  }
  setTimeout(() => process.exit(exitCode), 300);
}

async function waitForUrl(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shuttingDown) return;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (res.ok && (await res.json()).status === 'ready') return;
    } catch {
      // Wait for local cloud API startup.
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

async function main() {
  const argv = process.argv.slice(2);
  const localEnv = loadLocalEnvDefaults();
  const env = { ...localEnv, ...process.env };
  const settings = new RuntimeEnv(env);

  const localBackend = argv.includes('--local-backend') || settings.get('devLocalBackend') === '1';
  const withOpentv = argv.includes('--opentv');
  const targetArg = readArgValue(argv, '--target') ?? settings.get('remoteStudioOrigin');
  const portRaw = readArgValue(argv, '--port') ?? String(settings.number('devVitePort', 5173));
  const opentvPortRaw = readArgValue(argv, '--opentv-port') ?? '5174';
  const opentvApiArg = readArgValue(argv, '--opentv-api') ?? settings.get('devOpentvApiOrigin');
  const cookieArg = readArgValue(argv, '--cookie') ?? settings.get('remoteStudioCookie');
  const tokenArg = readArgValue(argv, '--token') ?? settings.get('remoteStudioToken');

  const port = Number.parseInt(portRaw, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`[dev] Invalid port: ${portRaw}`);
    process.exit(1);
  }
  const opentvPort = Number.parseInt(opentvPortRaw, 10);
  if (withOpentv && (!Number.isInteger(opentvPort) || opentvPort < 1 || opentvPort > 65535 || opentvPort === port)) {
    console.error(`[dev] Invalid OpenTV port: ${opentvPortRaw}`);
    process.exit(1);
  }

  const viteBin = path.join(
    repoRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'vite.cmd' : 'vite',
  );
  if (!existsSync(viteBin)) {
    console.error('[dev] Vite binary not found. Run `npm install` first.');
    process.exit(1);
  }

  let backendOrigin;
  if (localBackend) {
    const backendPort = settings.number('devBackendPort', 4174);
    backendOrigin = `http://127.0.0.1:${backendPort}`;
    console.log(`[dev] Starting local cloud backend (${backendOrigin}) with AUTH_MODE=dev…`);
    spawnChild(process.execPath, ['--experimental-strip-types', 'src/entrypoints/api.ts'], {
      name: 'cloud-api',
      env: {
        ...env,
        BIND_HOST: '127.0.0.1',
        ...RuntimeEnv.childEnv({
          port: backendPort,
          host: '127.0.0.1',
          publicOrigin: settings.get('publicOrigin') || backendOrigin,
        }),
        AUTH_MODE: env.AUTH_MODE || 'dev',
      },
    });
    await waitForUrl(`${backendOrigin}/api/health/ready`);
    if (shuttingDown) return;
    console.log(`[dev] Local cloud backend ready at ${backendOrigin}`);
  } else {
    if (!targetArg) {
      console.error(
        [
          '[dev] Missing cloud backend target.',
          '',
          'Option 1 — Frontend-only HMR against a test/staging cloud environment (recommended):',
          '  echo "APP_REMOTE_STUDIO_ORIGIN=https://<your-staging-host>" >> .env.local',
          '  npm run dev',
          '  # or pass once via CLI:',
          '  npm run dev -- --target=https://<your-staging-host>',
          '',
          'Option 2 — Full local cloud stack (requires Docker Postgres/Redis/S3):',
          '  Configure backing services and host variables as described in docs/local-studio-dev.md.',
          '  npm run dev -- --local-backend',
        ].join('\n'),
      );
      process.exit(1);
    }
    backendOrigin = parseRemoteOrigin(targetArg).origin;
  }

  let opentvWebOrigin;
  if (withOpentv) {
    const opentvRoot = path.join(repoRoot, 'packages', 'opentv-studio');
    const opentvViteBin = path.join(
      opentvRoot,
      'node_modules',
      '.bin',
      process.platform === 'win32' ? 'vite.cmd' : 'vite',
    );
    if (!existsSync(opentvViteBin)) {
      console.error('[dev] OpenTV Studio dependencies not found. Run `npm --prefix packages/opentv-studio install --ignore-scripts` first.');
      process.exit(1);
    }
    opentvWebOrigin = `http://127.0.0.1:${opentvPort}`;
    spawnChild(
      opentvViteBin,
      ['--config', 'web/vite.config.ts', '--host', '127.0.0.1', '--port', String(opentvPort), '--strictPort'],
      {
        name: 'vite-opentv',
        cwd: opentvRoot,
        env: {
          OPENTV_WEB_BASE: '/opentv-app/',
          OPENTV_WEB_PORT: String(opentvPort),
        },
      },
    );
  }

  console.log(`[dev] Studio HMR:   http://127.0.0.1:${port}/${withOpentv ? 'studios/tv' : ''}`);
  if (opentvWebOrigin) {
    console.log(`[dev] OpenTV HMR:   ${opentvWebOrigin}/opentv-app/`);
  }
  console.log(`[dev] Cloud API:    ${backendOrigin}`);
  if (!localBackend) {
    console.log(`[dev] Auth helper:  http://127.0.0.1:${port}/__dev-auth`);
  }

  spawnChild(
    viteBin,
    ['--config', 'studio/vite.dev.config.ts', '--host', '127.0.0.1', '--port', String(port)],
    {
      name: 'vite-studio',
      env: RuntimeEnv.childEnv({
        remoteStudioOrigin: backendOrigin,
        remoteStudioCookie: cookieArg,
        remoteStudioToken: tokenArg,
        ...(opentvWebOrigin ? { devOpentvWebOrigin: opentvWebOrigin } : {}),
        ...(opentvApiArg ? { devOpentvApiOrigin: opentvApiArg } : {}),
      }),
    },
  );
}

main().catch(err => {
  console.error('[dev]', err);
  shutdown(1);
});
