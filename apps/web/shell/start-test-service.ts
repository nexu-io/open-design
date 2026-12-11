import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, readdir, realpath, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createTestService } from './test-service.js';

if (process.env.OD_FIXED_TEST_SERVICE !== '1' || process.env.OD_FIXED_TEST_ORIGIN !== 'https://apps-test.powerformer.net') {
  throw new Error('Explicit fixed Test opt-in is required');
}
const data = process.env.OD_DATA_DIR;
if (!data || !resolve(data).startsWith('/') || (await realpath(data)) !== data) throw new Error('An explicit mounted data root is required');
const root = resolve(process.cwd());
const frames = resolve(root, '.tmp/od-platform-shell/frames');
const revisions = await readdir(frames);
if (!revisions.length || revisions.some(revision => !/^[a-f0-9]{64}$/.test(revision))) throw new Error('Invalid frame graph');
for (const revision of revisions) {
  if (!(await stat(resolve(frames, revision, 'index.html'))).isFile()) throw new Error('Missing frame entry');
}
const home = resolve(data, 'test-home');
await mkdir(home, { recursive: true });
const token = randomBytes(32).toString('hex');
// Local smoke can use dedicated ports, but never opens a LAN listener.
const local = process.env.OD_FIXED_TEST_LOCAL === '1';
function port(envName: string, fallback: number) {
  const value = Number(local ? process.env[envName] ?? fallback : fallback);
  if (!Number.isInteger(value) || value < 1024 || value > 65535) throw new Error('Invalid local test port');
  return value;
}
const daemonPort = port('OD_FIXED_TEST_DAEMON_PORT', 7456);
const servicePort = port('OD_FIXED_TEST_PORT', 4173);
const healthPort = port('OD_FIXED_TEST_HEALTH_PORT', 8081);
const bindHost = local ? '127.0.0.1' : '0.0.0.0';
const daemonOrigin = 'http://127.0.0.1:' + daemonPort;
const shellOrigin = process.env.OD_FIXED_TEST_ORIGIN;
const daemon = spawn(process.execPath, ['apps/daemon/dist/cli.js', '--host', '127.0.0.1', '--port', String(daemonPort), '--no-open'], {
  // Construct a minimal process environment, excluding any ambient
  // user/provider/cloud credentials. The Pod also has no external egress.
  env: {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    HOME: home,
    AMR_HOME: resolve(home, 'amr'),
    VELA_BIN: resolve(root, 'mocks/bin/vela'),
    TMPDIR: process.env.TMPDIR ?? '/tmp',
    NODE_ENV: 'production',
    NODE_OPTIONS: '--max-old-space-size=512',
    OD_DATA_DIR: data,
    OD_SANDBOX_MODE: '1',
    OD_API_TOKEN: token,
    OD_ALLOWED_ORIGINS: shellOrigin,
    OD_TELEMETRY_ENV: 'test',
  },
  stdio: 'ignore',
});
const service = await createTestService({ daemonOrigin, daemonToken: token, shellOrigin, framesRoot: frames });
let stopping = false;
function stop(code: number) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  service.server.close();
  service.health.close();
  daemon.kill('SIGTERM');
  const timeout = setTimeout(() => { daemon.kill('SIGKILL'); process.exit(code); }, 5000);
  timeout.unref();
}
daemon.on('error', () => stop(1));
daemon.on('exit', () => { if (!stopping) stop(1); });
process.once('SIGTERM', () => stop(0));
process.once('SIGINT', () => stop(0));
try {
  for (let attempt = 0; !(await service.ready()); attempt++) {
    if (attempt >= 60 || stopping) throw new Error('Test daemon not ready');
    await wait(500);
  }
  // Seed a non-networked, synthetic workspace; no login or provider key.
  const response = await fetch(daemonOrigin + '/api/app-config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ onboardingCompleted: true, agentId: 'codex',
      telemetry: { metrics: false, content: false }, privacyDecisionAt: Date.now() }),
    redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('Synthetic workspace seed failed');
  service.server.listen(servicePort, bindHost);
  service.health.listen(healthPort, bindHost);
} catch {
  console.error('Fixed Test daemon initialization failed');
  stop(1);
}
