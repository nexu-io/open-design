import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const execFileAsync = promisify(execFile);
const repoRoot = join(import.meta.dirname, '../..');
const installScript = join(repoRoot, 'deploy/scripts/install.sh');
const uninstallScript = join(repoRoot, 'deploy/scripts/uninstall.sh');
const updateScript = join(repoRoot, 'deploy/scripts/update.sh');
// `cp -r deploy/. <dir>` copies deploy's contents into <dir>. Built by string
// concatenation because path.join() normalizes the trailing "/." away, which
// would copy the directory itself to <dir>/deploy instead.
const deployCopySource = `${join(repoRoot, 'deploy')}/.`;

// Skip entire suite if Docker is not available
function isDockerAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('docker', ['info'], { timeout: 5000 }, (err) => resolve(!err));
  });
}

const dockerAvailable = await isDockerAvailable();

// uninstall.sh is run with a throwaway HOME so its systemd branch can never
// touch the real user unit. Overriding HOME also hides ~/.docker, so the
// active Docker endpoint (e.g. a rootless context) is resolved up front.
async function resolveDockerHost(): Promise<string | undefined> {
  if (process.env.DOCKER_HOST) return process.env.DOCKER_HOST;
  if (!dockerAvailable) return undefined;
  try {
    const { stdout } = await execFileAsync('docker', [
      'context', 'inspect', '--format', '{{.Endpoints.docker.Host}}',
    ]);
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

const dockerHost = await resolveDockerHost();

// Unique test identifier to isolate from real deployments
const TEST_ID = `od-test-${process.pid}`;

async function waitForHealth(port: number, timeoutMs = 30000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const resp = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (resp.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

interface TestContext {
  tmpDir: string;
  port: number;
  projectName: string;
  containerName: string;
  volumeName: string;
}

async function setupTestDir(port: number): Promise<TestContext> {
  const projectName = `${TEST_ID}-${port}`;
  const containerName = projectName;
  const volumeName = `${projectName}-data`;

  const tmpDir = await mkdtemp(join(tmpdir(), `${TEST_ID}-`));
  await execFileAsync('cp', ['-r', deployCopySource, tmpDir]);

  // Write a compose override that replaces the hardcoded names
  const override = {
    name: projectName,
    services: {
      'open-design': {
        container_name: containerName,
        volumes: [`${volumeName}:/app/.od`],
      },
    },
    volumes: {
      [volumeName]: {},
    },
  };
  await writeFile(
    join(tmpDir, 'docker-compose.override.yml'),
    JSON.stringify(override),
  );

  return { tmpDir, port, projectName, containerName, volumeName };
}

function testEnv(ctx: TestContext): Record<string, string> {
  return {
    ...process.env as Record<string, string>,
    COMPOSE_PROJECT_NAME: ctx.projectName,
  };
}

// Env for running uninstall.sh: everything testEnv sets, plus an isolated
// HOME and the pre-resolved Docker endpoint.
async function isolatedEnv(
  ctx: TestContext,
  extra: Record<string, string> = {},
): Promise<Record<string, string>> {
  const home = join(ctx.tmpDir, 'home');
  await mkdir(home, { recursive: true });
  return {
    ...testEnv(ctx),
    HOME: home,
    ...(dockerHost ? { DOCKER_HOST: dockerHost } : {}),
    COMPOSE_CONTAINER_NAME: ctx.containerName,
    ...extra,
  };
}

async function teardownTestDir(ctx: TestContext): Promise<void> {
  const script = join(ctx.tmpDir, 'scripts/uninstall.sh');
  const override = join(ctx.tmpDir, 'docker-compose.override.yml');

  // Run uninstall with the same override file so it targets the test container
  try {
    await readFile(override);
    await execFileAsync('bash', [script, '--non-interactive'], {
      timeout: 60_000,
      env: await isolatedEnv(ctx),
    });
  } catch {}

  // Force-remove the named volume as a safety net
  try {
    await execFileAsync('docker', ['volume', 'rm', '-f', ctx.volumeName], {
      timeout: 10_000,
    });
  } catch {}

  if (ctx.tmpDir) await rm(ctx.tmpDir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// help flag tests — do not require Docker
// ---------------------------------------------------------------------------
test('install.sh --help exits 0', async () => {
  const { stdout } = await execFileAsync('bash', [installScript, '--help']);
  assert.match(stdout, /Usage/);
  assert.match(stdout, /--non-interactive/);
  assert.match(stdout, /--port/);
});

test('uninstall.sh --help exits 0', async () => {
  const { stdout } = await execFileAsync('bash', [uninstallScript, '--help']);
  assert.match(stdout, /Usage/);
  assert.match(stdout, /--keep-data/);
});

test('update.sh --help exits 0', async () => {
  const { stdout } = await execFileAsync('bash', [updateScript, '--help']);
  assert.match(stdout, /Usage/);
  assert.match(stdout, /--image/);
});

// ---------------------------------------------------------------------------
// Docker integration tests — skipped when Docker is unavailable
// ---------------------------------------------------------------------------
test('install.sh --non-interactive creates .env and starts container', { skip: !dockerAvailable ? 'Docker not available' : false }, async () => {
  const ctx = await setupTestDir(17456);
  try {
    const script = join(ctx.tmpDir, 'scripts/install.sh');
    await execFileAsync('bash', [
      script,
      '--non-interactive',
      `--port=${ctx.port}`,
      '--no-systemd',
    ], {
      timeout: 120_000,
      env: testEnv(ctx),
    });

    // .env should contain the port
    const envContent = await readFile(join(ctx.tmpDir, '.env'), 'utf8');
    assert.match(envContent, new RegExp(`OPEN_DESIGN_PORT=${ctx.port}`));

    // Container should be healthy
    const healthy = await waitForHealth(ctx.port, 60_000);
    assert.ok(healthy, 'daemon did not become healthy within 60s');
  } finally {
    await teardownTestDir(ctx);
  }
});

test('update.sh restarts service and remains healthy', { skip: !dockerAvailable ? 'Docker not available' : false }, async () => {
  const ctx = await setupTestDir(17457);
  try {
    const installRun = join(ctx.tmpDir, 'scripts/install.sh');
    await execFileAsync('bash', [
      installRun,
      '--non-interactive',
      `--port=${ctx.port}`,
      '--no-systemd',
    ], {
      timeout: 120_000,
      env: testEnv(ctx),
    });

    await waitForHealth(ctx.port, 30_000);

    // Update
    await execFileAsync('bash', [
      join(ctx.tmpDir, 'scripts/update.sh'),
    ], {
      timeout: 120_000,
      cwd: ctx.tmpDir,
      env: testEnv(ctx),
    });

    const healthy = await waitForHealth(ctx.port, 30_000);
    assert.ok(healthy, 'daemon not healthy after update');
  } finally {
    await teardownTestDir(ctx);
  }
});

test('uninstall.sh removes containers and .env', { skip: !dockerAvailable ? 'Docker not available' : false }, async () => {
  const ctx = await setupTestDir(17458);
  try {
    const installRun = join(ctx.tmpDir, 'scripts/install.sh');
    await execFileAsync('bash', [
      installRun,
      '--non-interactive',
      `--port=${ctx.port}`,
      '--no-systemd',
    ], {
      timeout: 120_000,
      env: testEnv(ctx),
    });

    // Uninstall
    await execFileAsync('bash', [
      join(ctx.tmpDir, 'scripts/uninstall.sh'),
      '--non-interactive',
    ], {
      timeout: 60_000,
      env: await isolatedEnv(ctx),
    });

    // .env should be gone
    const envGone = await readFile(join(ctx.tmpDir, '.env'), 'utf8').catch(() => null);
    assert.equal(envGone, null, '.env should have been removed');

    // Container should not be running
    const { stdout: containers } = await execFileAsync('docker', ['ps', '--format', '{{.Names}}']);
    assert.ok(!containers.includes(ctx.containerName), 'container should not be running after uninstall');
  } finally {
    await teardownTestDir(ctx);
  }
});

// ---------------------------------------------------------------------------
// uninstall ownership tests — Docker-gated, but never build the OpenDesign
// image: the compose service is swapped for alpine so they run in seconds.
// ---------------------------------------------------------------------------
const SAFE_IMAGE = 'alpine:latest';

async function docker(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('docker', args, { timeout: 60_000 });
  return stdout.trim();
}

async function dockerExists(kind: 'container' | 'volume', name: string): Promise<boolean> {
  try {
    await execFileAsync('docker', [kind, 'inspect', name], { timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

async function forceRemove(kind: 'container' | 'volume', name: string): Promise<void> {
  try {
    await execFileAsync('docker', [kind, 'rm', '-f', name], { timeout: 30_000 });
  } catch {}
}

// A copy of deploy/ whose compose override replaces the real image with a
// sleeping alpine container under unique project/container/volume names.
async function setupLightTestDir(tag: string): Promise<TestContext> {
  const projectName = `${TEST_ID}-${tag}`;
  const containerName = projectName;
  const tmpDir = await mkdtemp(join(tmpdir(), `${TEST_ID}-`));
  await execFileAsync('cp', ['-r', deployCopySource, tmpDir]);
  const override = {
    name: projectName,
    services: {
      'open-design': {
        image: SAFE_IMAGE,
        command: ['sleep', '600'],
        container_name: containerName,
      },
    },
  };
  await writeFile(join(tmpDir, 'docker-compose.override.yml'), JSON.stringify(override));
  // The base file's volume keeps its default key, so compose prefixes it
  // with the unique project name.
  return { tmpDir, port: 0, projectName, containerName, volumeName: `${projectName}_open_design_data` };
}

async function composeUp(ctx: TestContext): Promise<void> {
  // A unique port keeps the bridge mapping from clashing with a real install.
  const port = String(20000 + (process.pid % 20000));
  await execFileAsync('docker', [
    'compose',
    '-f', join(ctx.tmpDir, 'docker-compose.yml'),
    '-f', join(ctx.tmpDir, 'docker-compose.override.yml'),
    'up', '-d', '--no-build',
  ], { timeout: 120_000, env: { ...await isolatedEnv(ctx), OPEN_DESIGN_PORT: port } });
}

async function runUninstall(ctx: TestContext, extra: Record<string, string> = {}, args: string[] = []) {
  return execFileAsync('bash', [
    join(ctx.tmpDir, 'scripts/uninstall.sh'),
    '--non-interactive',
    ...args,
  ], { timeout: 120_000, env: await isolatedEnv(ctx, extra) });
}

async function cleanupLight(ctx: TestContext, extra: { containers?: string[]; volumes?: string[] } = {}) {
  for (const name of [ctx.containerName, ...(extra.containers ?? [])]) await forceRemove('container', name);
  for (const name of [ctx.volumeName, ...(extra.volumes ?? [])]) await forceRemove('volume', name);
  try {
    await execFileAsync('docker', ['network', 'rm', `${ctx.projectName}_default`], { timeout: 30_000 });
  } catch {}
  await rm(ctx.tmpDir, { recursive: true, force: true });
}

const dockerSkip = !dockerAvailable ? 'Docker not available' : false;

test('uninstall.sh leaves a same-named container it did not create', { skip: dockerSkip }, async () => {
  const ctx = await setupLightTestDir('foreign-ctr');
  const foreign = `${ctx.projectName}-foreign`;
  try {
    await docker(['create', '--name', foreign, SAFE_IMAGE, 'true']);

    const { stderr } = await runUninstall(ctx, { COMPOSE_CONTAINER_NAME: foreign }, ['--keep-data']);

    assert.ok(await dockerExists('container', foreign), 'foreign container must survive uninstall');
    assert.match(stderr, /not created by this OpenDesign install/);
  } finally {
    await cleanupLight(ctx, { containers: [foreign] });
  }
});

test('uninstall.sh leaves a same-named volume it did not create', { skip: dockerSkip }, async () => {
  const ctx = await setupLightTestDir('foreign-vol');
  const foreignVolume = `${ctx.projectName}-foreign-vol`;
  try {
    await docker(['volume', 'create', foreignVolume]);

    await runUninstall(ctx, { COMPOSE_VOLUME_NAME: foreignVolume });

    assert.ok(await dockerExists('volume', foreignVolume), 'foreign volume must survive uninstall');
  } finally {
    await cleanupLight(ctx, { volumes: [foreignVolume] });
  }
});

for (const state of ['running', 'stopped'] as const) {
  test(`uninstall.sh removes its own ${state} container and data volume`, { skip: dockerSkip }, async () => {
    const ctx = await setupLightTestDir(`own-${state}`);
    try {
      await composeUp(ctx);
      if (state === 'stopped') await docker(['stop', '-t', '0', ctx.containerName]);
      assert.ok(await dockerExists('container', ctx.containerName), 'precondition: own container exists');
      assert.ok(await dockerExists('volume', ctx.volumeName), 'precondition: own volume exists');

      await runUninstall(ctx);

      assert.equal(await dockerExists('container', ctx.containerName), false, 'own container should be removed');
      assert.equal(await dockerExists('volume', ctx.volumeName), false, 'own data volume should be removed');
      const leftovers = await docker(['ps', '-aq', '--filter', `label=com.docker.compose.project=${ctx.projectName}`]);
      assert.equal(leftovers, '', 'no labelled containers should remain');
    } finally {
      await cleanupLight(ctx);
    }
  });
}
