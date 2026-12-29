import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { findRuntimeEnvViolations, RETIRED_NAMES } from '../scripts/check-runtime-env.ts';
import { ENV_KEYS, RuntimeEnv } from '../shared/runtime-env.ts';

describe('runtime environment', () => {
  it('reads only the registered name', () => {
    assert.equal(new RuntimeEnv({ APP_DATA_DIR: '/data' }).get('dataDir'), '/data');
    // Retired names are not read here; local installations adopt the legacy data directory once at startup.
    assert.equal(new RuntimeEnv({ ['MOTION_' + 'DATA_DIR']: '/old' }).get('dataDir'), undefined);
    assert.equal(new RuntimeEnv({ APP_DEPLOYMENT_MODE: 'cloud' }).deploymentMode(), 'cloud');
  });

  it('treats empty values as not configured and trims values', () => {
    assert.equal(new RuntimeEnv({ APP_DATA_DIR: ' /data ' }).get('dataDir'), '/data');
    assert.equal(new RuntimeEnv({ APP_DATA_DIR: '  ' }).has('dataDir'), false);
    assert.equal(new RuntimeEnv({ APP_DATA_DIR: '' }).raw('dataDir'), undefined);
  });

  it('distinguishes an explicitly empty value from an unset one', () => {
    const vars = new RuntimeEnv({ APP_POSTHOG_HOST: '' });
    assert.equal(vars.isSet('posthogHost'), true);
    assert.equal(vars.has('posthogHost'), false);
    assert.equal(vars.isSet('posthogKey'), false);
  });

  it('parses switches, numbers and lists with fallbacks', () => {
    const vars = new RuntimeEnv({ APP_HEADLESS: 'yes', APP_TELEMETRY: 'off', PORT: 'abc', APP_DEV_VITE_PORT: '5180', APP_ALLOWED_HOSTS: 'a.test, ,b.test' });
    assert.equal(vars.bool('headless'), true);
    assert.equal(vars.bool('telemetry', true), false);
    assert.equal(vars.bool('desktopDevtools', true), true);
    assert.equal(vars.number('port', 4173), 4173);
    assert.equal(vars.number('devVitePort', 5173), 5180);
    assert.equal(vars.number('devBackendPort'), undefined);
    assert.deepEqual(vars.list('allowedHosts'), ['a.test', 'b.test']);
  });

  it('treats an unknown deployment mode as a local installation', () => {
    assert.equal(new RuntimeEnv({}).deploymentMode(), 'local');
    assert.equal(new RuntimeEnv({ APP_DEPLOYMENT_MODE: 'Hybrid' }).deploymentMode(), 'hybrid');
    assert.equal(new RuntimeEnv({ APP_DEPLOYMENT_MODE: 'staging' }).deploymentMode(), 'local');
  });

  it('builds child process environments and writes into a source', () => {
    assert.deepEqual(RuntimeEnv.childEnv({ dataDir: '/data', port: 4173, browserPath: undefined }), { APP_DATA_DIR: '/data', PORT: '4173' });
    const source: Record<string, string | undefined> = {};
    const vars = new RuntimeEnv(source);
    vars.set('sharedEditor', '0');
    assert.equal(source.APP_SHARED_EDITOR, '0');
    vars.setDefault('sharedEditor', '1');
    assert.equal(vars.get('sharedEditor'), '0');
    vars.set('sharedEditor', undefined);
    assert.equal(vars.has('sharedEditor'), false);
  });

  it('reads the current process environment even after it is replaced', (t) => {
    t.mock.property(process, 'env', { ...process.env, APP_PRISM_ENV: 'dev' });
    assert.equal(new RuntimeEnv().get('prismEnv'), 'dev');
  });

  it('uses the APP_ prefix or a standard name, with every name registered once', () => {
    const names = ENV_KEYS.map(key => RuntimeEnv.nameOf(key));
    assert.equal(new Set(names).size, names.length);
    for (const name of names) assert.match(name, /^(?:APP_[A-Z0-9_]+|PORT|HOST)$/);
    for (const replacement of Object.values(RETIRED_NAMES)) assert.ok(names.includes(replacement), replacement);
  });
});

describe('runtime environment check', () => {
  it('keeps the deployed Prism secret binding and flags retired process keys in the same files', async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'runtime-env-prism-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const current = RuntimeEnv.nameOf('prismInternalOrigin');
    const old = Object.keys(RETIRED_NAMES).find(name => RETIRED_NAMES[name] === current);
    assert.ok(old);
    const workflow = '.github/workflows/deploy-game-templates-dev.yml';
    const binding = `${current}: \${{ secrets.${old} }}`;
    const deployedWorkflow = await readFile(new URL(`../${workflow}`, import.meta.url), 'utf8');
    assert.ok(deployedWorkflow.split('\n').some(line => line.trim() === binding));
    const docs = 'docs/repository-storage.md';
    await mkdir(path.join(root, '.github/workflows'), { recursive: true });
    await mkdir(path.join(root, 'docs'));
    await writeFile(path.join(root, workflow), [
      `  ${binding}`,
      `  ${old}: \${{ secrets.${old} }}`,
    ].join('\n'));
    await writeFile(path.join(root, docs), `Read \`secrets.${old}\` and set ${old}.`);
    await writeFile(path.join(root, 'importer.py'), `origin = os.getenv('${old}')`);
    const found = await findRuntimeEnvViolations(root);
    assert.deepEqual(found.map(v => `${v.file}:${v.line}:${v.name}`).sort(), [
      `${workflow}:2:${old}`, `${workflow}:2:${old}`, `${docs}:1:${old}`, `importer.py:1:${old}`,
    ].sort());
  });

  it('flags direct access, retired names in tests, and ignores comments and other names', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'runtime-env-check-'));
    const retired = 'MOTION_' + 'DATA_DIR';
    try {
      await mkdir(path.join(root, 'shared'));
      await mkdir(path.join(root, 'src'));
      await mkdir(path.join(root, 'tests'));
      await writeFile(path.join(root, 'shared/runtime-env.ts'), "export const name = 'APP_DATA_DIR';\n");
      await writeFile(path.join(root, 'reader.ts'), [
        '// APP_DATA_DIR is documented here',
        'const a = process.env.APP_DATA_DIR;',
        "const b = env['APP_HEADLESS'];",
        'const c = { APP_TELEMETRY: "0" };',
        'const d = options.environment?.APP_LLM_TRACE_SAMPLE_RATE;',
        'const e = process.env.CODEX_HOME;',
      ].join('\n'));
      // The cloud configuration object uses these names as field names.
      await writeFile(path.join(root, 'src/route.ts'), 'const origin = config.APP_PUBLIC_ORIGIN;\nconst port = env.PORT;\n');
      // Tests may name current variables, but not retired ones.
      await writeFile(path.join(root, 'tests/a.test.ts'), `const env = { APP_DATA_DIR: '/a', ${retired}: '/b' };\n`);
      const found = (await findRuntimeEnvViolations(root)).map(item => `${item.file}:${item.line}:${item.name}`);
      assert.deepEqual(found.sort(), [
        'reader.ts:2:APP_DATA_DIR',
        'reader.ts:3:APP_HEADLESS',
        'reader.ts:4:APP_TELEMETRY',
        'reader.ts:5:APP_LLM_TRACE_SAMPLE_RATE',
        'src/route.ts:2:PORT',
        `tests/a.test.ts:1:${retired}`,
      ].sort());
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
