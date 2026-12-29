// The cloud game routes run without a data disk when Shelf keeps the games (OPEND-6399).
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cloudDataRoot, isCloudBridgeEnabled, parseConfig } from '../../src/infra/config.ts';

const base = {
  NODE_ENV: 'test', WORKER_ROLE: 'api', AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock',
  APP_PUBLIC_ORIGIN: 'https://motion.example.test',
  DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion', REDIS_URL: 'redis://127.0.0.1:6379',
};

test('Shelf enables the cloud bridge without APP_DATA_DIR and its working directory is pod-local', () => {
  const withShelf = parseConfig({ ...base, SHELF_BASE_URL: 'http://shelf.example.test' });
  assert.equal(withShelf.gameShelfConfigured, true);
  assert.equal(isCloudBridgeEnabled(withShelf), true);
  assert.equal(cloudDataRoot(withShelf), path.join(tmpdir(), 'opengame-cloud'));

  const withDirectory = parseConfig({ ...base, SHELF_BASE_URL: 'http://shelf.example.test', APP_DATA_DIR: '/data' });
  assert.equal(cloudDataRoot(withDirectory), '/data', 'a configured directory is used as the cache');

  const diskOnly = parseConfig({ ...base, APP_DATA_DIR: '/data' });
  assert.equal(diskOnly.gameShelfConfigured, false);
  assert.equal(isCloudBridgeEnabled(diskOnly), true, 'without Shelf the data directory holds the games');

  assert.equal(isCloudBridgeEnabled(parseConfig(base)), false, 'neither keeps the routes disabled');
});
