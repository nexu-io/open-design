import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  assertCloudInternalSdks,
  INTERNAL_SDK_PACKAGES,
  InternalSdkMissingError,
  isInternalSdkInstalled,
  missingInternalSdks,
  resolveInternalSdk,
} from '../../gateway/cloud/internal-sdk.ts';
import { parseConfig } from '../../src/infra/config.ts';

const root = path.resolve(import.meta.dirname, '../..');
const unavailable = (specifier: string): string => {
  throw Object.assign(new Error(`Cannot find package '${specifier}'`), { code: 'ERR_MODULE_NOT_FOUND' });
};

test('a public installation without the private SDKs reports them as missing with installation guidance', () => {
  for (const name of INTERNAL_SDK_PACKAGES) {
    assert.equal(isInternalSdkInstalled(name, unavailable), false);
    assert.throws(() => resolveInternalSdk(name, unavailable), (error: unknown) => {
      assert(error instanceof InternalSdkMissingError);
      assert.equal(error.code, 'INTERNAL_SDK_MISSING');
      assert.match(error.message, new RegExp(`${name} is not installed`));
      assert.match(error.message, /optional dependency installed only for cloud deployments/);
      return true;
    });
  }
  assert.deepEqual(missingInternalSdks(unavailable), [...INTERNAL_SDK_PACKAGES]);
});

test('local and unconfigured cloud modes start without the private SDKs; configured cloud fails closed', () => {
  assert.doesNotThrow(() => assertCloudInternalSdks({ cloud: false, required: true }, unavailable));
  assert.doesNotThrow(() => assertCloudInternalSdks({ cloud: true, required: false }, unavailable));
  assert.throws(
    () => assertCloudInternalSdks({ cloud: true, required: true }, unavailable),
    /INVALID_CONFIG: cloud mode requires @powerformer-internal\/pilot-sdk and @powerformer-internal\/shelf-sdk\. .*cloud-npm-ci\.sh/,
  );
});

test('cloud installs (CI, images) resolve both SDKs, so configured cloud config still parses', () => {
  assert.deepEqual(missingInternalSdks(), []);
  assert.doesNotThrow(() => assertCloudInternalSdks({ cloud: true, required: true }));
  const config = parseConfig({
    APP_DEPLOYMENT_MODE: 'cloud',
    APP_TRACKING_ENV: 'test',
    NODE_ENV: 'test',
    AUTH_MODE: 'dev',
    PILOT_URLS: 'https://pilot.invalid',
    DATABASE_URL: 'postgres://user:pass@127.0.0.1:5432/db',
    REDIS_URL: 'redis://127.0.0.1:6379',
    MODEL_GATEWAY_MODE: 'mock',
  });
  assert.equal(config.APP_DEPLOYMENT_MODE, 'cloud');
});

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(path.join(root, directory), { withFileTypes: true });
  const files = await Promise.all(entries.map(async entry => {
    const relative = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === 'build' ? [] : sourceFiles(relative);
    return /\.(?:[cm]?[jt]sx?)$/.test(entry.name) ? [relative] : [];
  }));
  return files.flat();
}

test('runtime code loads the private SDKs only through the optional loader', async () => {
  const files = (await Promise.all(['gateway', 'src', 'shared', 'studio/src', 'scripts', 'tracking'].map(sourceFiles))).flat();
  const offenders: string[] = [];
  for (const file of files) {
    if (file === path.join('gateway', 'cloud', 'internal-sdk.ts')) continue;
    const text = await readFile(path.join(root, file), 'utf8');
    // Value imports, re-exports, dynamic import() calls and require()/resolve() of the SDK would load it in local mode.
    const valueImport = /^\s*(?:import|export)\s+(?!type\b)[^;]*?from\s+['"]@powerformer-internal\//m;
    const sideEffectImport = /^\s*import\s+['"]@powerformer-internal\//m;
    const dynamicLoad = /(?<!typeof )\b(?:import|require|resolve)\(\s*['"]@powerformer-internal\//;
    if (valueImport.test(text) || sideEffectImport.test(text) || dynamicLoad.test(text)) offenders.push(file);
  }
  assert.deepEqual(offenders, []);
});
