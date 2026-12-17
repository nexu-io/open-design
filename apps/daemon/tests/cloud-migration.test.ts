import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { MigrationApprovalResponse, MigrationScanResponse, ProjectsResponse } from '@open-design/contracts';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createScanner } from '../src/cloud-migration/scanner.js';
import { digest, MiB } from '../src/cloud-migration/policy.js';
import { createReceiptStore } from '../src/cloud-migration/receipts.js';

let started: { url: string; server: Server; shutdown?: () => Promise<void> };
let external: string;
let data: string;
let base: string;

function post(action: string, input: unknown) {
  return fetch(base + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
}

async function scan() {
  const response = await post('scan', { externalDirs: [external] });
  expect(response.status).toBe(200);
  return await response.json() as MigrationScanResponse;
}

beforeAll(async () => {
  data = await mkdtemp(join(tmpdir(), 'migration-state-'));
  external = await mkdtemp(join(tmpdir(), 'migration-external-'));
  vi.stubEnv('OD_DATA_DIR', data);
  vi.stubEnv('OPEN_DESIGN_MIGRATION_STATE_PATH', join(data, 'state.json'));
  vi.stubEnv('OPEN_DESIGN_MIGRATION_EXTERNAL_DIRS', '');
  const { startServer } = await import('../src/server.js');
  started = await startServer({ port: 0, returnServer: true }) as unknown as typeof started;
  base = started.url + '/api/cloud-migration/';
  for (const [id, file] of [['html', 'index.html'], ['react', 'view.tsx'], ['vector', 'icon.svg']] as const) {
    const response = await fetch(started.url + '/api/projects', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name: id, metadata: { kind: 'prototype' }, skipDiscoveryBrief: true }),
    });
    expect(response.status).toBe(200);
    const dir = join(data, 'projects', id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, file), id);
  }
  for (const file of ['index.html', 'env.ts', 'environment.ts', '.env', '.ENV.local', '.env_secret', '.envrc',
    'id_rsa', 'secret.pem', '.aws/credentials', '.git/config', 'node_modules/lib']) {
    await mkdir(join(external, file, '..'), { recursive: true });
    await writeFile(join(external, file), file);
  }
  await symlink(data, join(external, 'escape'), 'junction');
  await writeFile(join(external, 'big'), '');
  await truncate(join(external, 'big'), 101 * MiB);
}, 45000);

afterAll(async () => {
  await started?.shutdown?.();
  started?.server.closeAllConnections();
  started?.server.close();
  vi.unstubAllEnvs();
  for (const dir of [data, external]) if (dir) await rm(dir, { recursive: true, force: true });
});

it('classifies managed projects and reports only safe external candidates', async () => {
  const result = await scan();
  expect(result.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'html', bucket: 'editable', defaultSelected: true }),
    expect.objectContaining({ id: 'react', bucket: 'archived', formatLabel: 'React Component' }),
    expect.objectContaining({ id: 'vector', bucket: 'archived', formatLabel: 'SVG Asset Pack' }),
  ]));
  const item = result.items.find(i => i.bucket === 'external_dir')!;
  expect(item.defaultSelected).toBe(false);
  expect(item.externalFiles?.map(f => f.name)).toEqual(['env.ts', 'environment.ts', 'index.html']);
  expect(item.skippedSensitiveFiles).toHaveLength(9);
  expect(result.excludedSecretExamples).toHaveLength(8);
  expect(result.excludedSecretsCount).toBeGreaterThanOrEqual(9);
  expect(result.oversizedSkippedCount).toBe(1);
});

it('binds consent and registered binary reads to the scanned subset and snapshot', async () => {
  const { snapshotId, items } = await scan();
  const ref = { snapshotId, sourceProjectId: items.find(i => i.bucket === 'external_dir')!.id };
  expect((await post('manifest', ref)).status).toBe(403);
  for (const includedPaths of [[], ['.env'], ['../env.ts']]) {
    expect((await post('approve-external', { ...ref, includedPaths })).status).toBe(400);
  }
  const approval = await post('approve-external', { ...ref, includedPaths: ['env.ts'] });
  const { consentId, approvedFileCount } = await approval.json() as MigrationApprovalResponse;
  expect(approvedFileCount).toBe(1);
  const blob = base + 'blobs/' + snapshotId + '/';
  expect((await fetch(blob + digest('env.ts'))).status).toBe(404);
  const manifest = await (await post('manifest', { ...ref, consentId })).json();
  expect(manifest).toMatchObject({
    projectMode: 'archived', entryPath: 'env.ts', files: [{ path: 'env.ts', blobSha256: digest('env.ts') }],
  });
  const bytes = await fetch(blob + digest('env.ts'));
  expect(bytes.headers.get('content-type')).toBe('application/octet-stream');
  expect(bytes.headers.get('cache-control')).toBe('no-store');
  expect(await bytes.text()).toBe('env.ts');
  expect((await fetch(blob + digest('index.html'))).status).toBe(404);
  expect((await post('manifest', { ...ref, consentId, snapshotId: (await scan()).snapshotId })).status).toBe(403);
  await writeFile(join(external, 'env.ts'), 'changed');
  expect((await fetch(blob + digest('env.ts'))).status).toBe(409);
  expect((await post('manifest', { ...ref, consentId })).status).toBe(409);
});

it('persists only receipt fields and reversibly hides local rows without touching files', async () => {
  const file = join(data, 'projects/html/index.html');
  const before = await stat(file);
  const receipt = {
    sourceProjectId: 'html', cloudProjectId: 'cloud', workspaceId: 'workspace', sourceArchiveKey: 'archive',
    title: 'html', formatLabel: 'HTML Prototype', projectMode: 'editable', migratedAt: new Date().toISOString(),
  };
  expect(await (await post('receipts', { upsert: [receipt, { ...receipt, uploadToken: 'private' }] })).json())
    .toEqual({ receipts: [receipt] });
  const store = createReceiptStore(join(data, 'state.json'));
  const visible = async () => (await (await fetch(started.url + '/api/projects')).json() as ProjectsResponse).projects
    .some((p: { id: string }) => p.id === 'html');
  for (const hidden of [true, false]) {
    expect((await post('soft-hide', { hidden })).status).toBe(200);
    expect(store.read()).toEqual({ receipts: [receipt], softHidden: hidden, softHiddenIds: hidden ? ['html'] : [] });
    expect(await visible()).toBe(!hidden);
  }
  expect(await (await post('receipts', { removeCloudProjectIds: ['cloud'] })).json()).toEqual({ receipts: [] });
  expect(await readFile(file, 'utf8')).toBe('html');
  expect((await stat(file)).mtimeMs).toBe(before.mtimeMs);
});

it('allows trusted PNA preflight and denies unknown browser origins', async () => {
  const Origin = 'https://opendesign-domain-three.open-design.powerformer.net';
  const res = await fetch(base + 'scan', { method: 'OPTIONS', headers: { Origin } });
  expect(res.status).toBe(204);
  expect(res.headers.get('access-control-allow-origin')).toBe(Origin);
  expect(res.headers.get('access-control-allow-private-network')).toBe('true');
  for (const origin of ['https://evil.example', 'https://open-design.ai.evil.example', 'null']) {
    expect((await fetch(base + 'account', { headers: { origin } })).status).toBe(403);
  }
});

it('serves account metadata through the CLI', async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [
    'dist/cli.js', 'cloud-migration', 'account', '--json', '--daemon-url', started.url,
  ]);
  expect(JSON.parse(stdout)).toMatchObject({ localProjectCount: 3 });
});

it('rejects replaced directories, expired scans, and projects over the byte quota', async () => {
  const directory = join(data, 'fixture');
  const sub = join(directory, 'nested');
  await mkdir(sub, { recursive: true });
  await writeFile(join(sub, 'index.html'), 'safe');
  const scanner = createScanner(() => [{ id: 'test', title: 'test', directory, external: false }], true, data);
  const { snapshotId } = await scanner.scan({});
  const ref = { snapshotId, sourceProjectId: 'test' };
  expect(await scanner.buildApprovedManifest(ref)).toMatchObject({ entryPath: 'nested/index.html' });
  await rm(sub, { recursive: true });
  await symlink(external, sub, 'junction');
  await expect(scanner.readApprovedBlob({ snapshotId, sha256: digest('safe') })).rejects.toMatchObject({ status: 409 });
  await expect(scanner.buildApprovedManifest(ref)).rejects.toMatchObject({ status: 409 });
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31 * 60_000);
  try {
    await expect(scanner.buildApprovedManifest(ref)).rejects.toMatchObject({ status: 404 });
  } finally {
    clock.mockRestore();
  }
  for (const name of ['one', 'two', 'three']) {
    await writeFile(join(directory, name), '');
    await truncate(join(directory, name), 90 * MiB);
  }
  expect(await scanner.scan({})).toMatchObject({ items: [], oversizedSkippedCount: 1 });
});

it('refuses a state override inside a project', async () => {
  const file = join(external, 'environment.ts');
  const store = createReceiptStore(join(external, 'new-state.json'), () => [external]);
  expect(() => store.setLocalSoftHide({ hidden: false })).toThrow('outside projects');
  expect(await readFile(file, 'utf8')).toBe('environment.ts');
  await expect(stat(join(external, 'new-state.json'))).rejects.toMatchObject({ code: 'ENOENT' });
});
