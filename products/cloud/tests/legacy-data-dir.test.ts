import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findRuntimeEnvViolations } from '../scripts/check-runtime-env.ts';
import { adoptLegacyDataDir, runtimeEnv, type EnvSource } from '../shared/runtime-env.ts';

const root = fileURLToPath(new URL('../', import.meta.url));

/** The data directory a fresh process resolves for the given environment (no inherited product variables). */
function resolvedDataDir(env: EnvSource): string {
  const clean = Object.fromEntries(Object.entries(runtimeEnv.source).filter(([name]) => !/^(?:APP_|MOTION_)/.test(name)));
  return execFileSync(process.execPath, [
    '--experimental-strip-types', '--input-type=module', '-e',
    `const { defaultDataDir } = await import(${JSON.stringify(new URL('../workspace.ts', import.meta.url).href)}); process.stdout.write(defaultDataDir);`,
  ], { cwd: root, env: { ...clean, APP_TELEMETRY: '0', ...env }, encoding: 'utf8' });
}

describe('legacy MOTION_DATA_DIR compatibility', () => {
  it('adopts the legacy data directory only for local installations without APP_DATA_DIR', () => {
    const local: EnvSource = { MOTION_DATA_DIR: ' /legacy/data ' };
    assert.equal(adoptLegacyDataDir(local), true);
    assert.equal(local.APP_DATA_DIR, '/legacy/data');

    const hybrid: EnvSource = { APP_DEPLOYMENT_MODE: 'hybrid', MOTION_DATA_DIR: '/legacy/data' };
    assert.equal(adoptLegacyDataDir(hybrid), true);
    assert.equal(hybrid.APP_DATA_DIR, '/legacy/data');

    const both: EnvSource = { APP_DATA_DIR: '/current', MOTION_DATA_DIR: '/legacy/data' };
    assert.equal(adoptLegacyDataDir(both), false);
    assert.equal(both.APP_DATA_DIR, '/current');

    // An explicitly empty APP_DATA_DIR asks for the default directory and is respected.
    const explicitDefault: EnvSource = { APP_DATA_DIR: '', MOTION_DATA_DIR: '/legacy/data' };
    assert.equal(adoptLegacyDataDir(explicitDefault), false);
    assert.equal(explicitDefault.APP_DATA_DIR, '');

    const cloud: EnvSource = { APP_DEPLOYMENT_MODE: 'cloud', MOTION_DATA_DIR: '/legacy/data' };
    assert.equal(adoptLegacyDataDir(cloud), false);
    assert.equal(cloud.APP_DATA_DIR, undefined);

    const blank: EnvSource = { MOTION_DATA_DIR: '  ' };
    assert.equal(adoptLegacyDataDir(blank), false);
    assert.equal(blank.APP_DATA_DIR, undefined);
  });

  it('a local process started with only MOTION_DATA_DIR keeps its projects there', async () => {
    const legacy = await mkdtemp(path.join(os.tmpdir(), 'legacy-data-dir-'));
    try {
      assert.equal(resolvedDataDir({ MOTION_DATA_DIR: legacy }), legacy);
      assert.equal(resolvedDataDir({ MOTION_DATA_DIR: legacy, APP_DATA_DIR: '/current/data' }), '/current/data');
      // Cloud deployments keep the current behaviour: the legacy name is ignored.
      assert.notEqual(resolvedDataDir({ MOTION_DATA_DIR: legacy, APP_DEPLOYMENT_MODE: 'cloud' }), legacy);
      assert.equal(resolvedDataDir({ MOTION_DATA_DIR: legacy, APP_DEPLOYMENT_MODE: 'cloud' }), resolvedDataDir({}));
    } finally {
      await rm(legacy, { recursive: true, force: true });
    }
  });

  it('the repository check allows the legacy data directory only where compatibility needs it', async () => {
    const fixture = await mkdtemp(path.join(os.tmpdir(), 'legacy-data-dir-check-'));
    try {
      await mkdir(path.join(fixture, 'shared'));
      await mkdir(path.join(fixture, 'tests'));
      const otherRetired = 'MOTION_' + 'HEADLESS';
      await writeFile(path.join(fixture, 'shared/runtime-env.ts'), `const a = 'MOTION_DATA_DIR';\nconst b = '${otherRetired}';\n`);
      await writeFile(path.join(fixture, '.mcp.json'), '{"env_vars": ["APP_DATA_DIR", "MOTION_DATA_DIR"]}\n');
      await writeFile(path.join(fixture, 'tests/other.test.ts'), "const env = { MOTION_DATA_DIR: '/a' };\n");
      const found = (await findRuntimeEnvViolations(fixture)).map(item => `${item.file}:${item.line}:${item.name}`);
      assert.deepEqual(found.sort(), [`shared/runtime-env.ts:2:${otherRetired}`, 'tests/other.test.ts:1:MOTION_DATA_DIR'].sort());
      assert.deepEqual(await findRuntimeEnvViolations(root), []);
    } finally {
      await rm(fixture, { recursive: true, force: true });
    }
  });
});
