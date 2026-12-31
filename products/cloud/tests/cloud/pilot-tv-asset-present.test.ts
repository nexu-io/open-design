import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TvInternalNodeOutputAsset } from '../../packages/opentv-contracts/index.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { handlePilotPresent } from '../../src/mcp/pilot-kernel-extras.ts';
import type { PilotTvPort } from '../../gateway/pilot/pilot-tv-kernel.ts';
import { McpToolDispatcher, type McpDomainPorts } from '../../src/mcp/tool-dispatcher.ts';

const assetId = 'db62400b-7728-470a-a81b-fa862e78aeb0';
const projectId = 'tv-project';
const canvasId = 'canvas-1';
const tv = { target: 'artifact', studio: 'tv', projectId, assetId };
const claims = { workspaceId: 'ws', userId: 'member', chatId: 'chat', turnId: 'turn' };
const auth: AuthContext = {
  ...claims, role: 'viewer', authMethod: 'pilot_turn', pilotTurn: claims, authMode: 'oidc',
  scopes: ['mcp:tools', 'projects:read'], effectiveWriteAccess: 'read_only',
};
const workspaceScopes = ['mcp:tools', 'assets:read'] as const;

function present(input: Record<string, unknown>, ports: McpDomainPorts = {}, scopes = auth.scopes) {
  return handlePilotPresent({ auth: { ...auth, scopes }, supportsMcpAppsUi: false }, ports,
    'https://app.example.test', input, claims, error => error);
}

function tvPorts(bridge: Partial<PilotTvPort>): McpDomainPorts {
  return { pilotTv: bridge as PilotTvPort };
}

function active(...assets: TvInternalNodeOutputAsset[]) {
  return {
    projectId, canvasId, revision: '3',
    outputs: [{ nodeId: 'node', label: 'Final cut', type: 'editor', status: 'done', assets }],
  };
}

function canvas(data: Record<string, unknown>) {
  return {
    projectId, canvasId, name: 'Film', revision: '3', embedPath: '/canvas',
    graph: { nodes: [{ id: 'node', data }], edges: [] },
  };
}

test('Pilot presents a stitched MP4 with project read access, durable URLs and no workspace or graph lookup', async () => {
  const filename = assetId + '.mp4';
  const ports = tvPorts({
    async getCanvasOutputs(actor, input) {
      assert.equal(actor.workspaceId, claims.workspaceId);
      assert.equal(actor.memberId, claims.userId);
      assert.equal(actor.writable, false);
      assert.deepEqual(input, { projectId, canvasId });
      return active({ assetId, name: filename, relativePath: filename, kind: 'video', url: 'https://signed.example.test/private' });
    },
    async getCanvas() { assert.fail('An active hit must not load the graph'); },
  });
  const config = parseConfig({
    APP_PRODUCT: 'opengame', NODE_ENV: 'test', WORKER_ROLE: 'api', APP_PUBLIC_ORIGIN: 'https://app.example.test',
    AUTH_MODE: 'dev', MODEL_GATEWAY_MODE: 'mock', DATABASE_URL: 'postgres://localhost/test', REDIS_URL: 'redis://localhost',
  });
  const response = await new McpToolDispatcher(config, ports).dispatch('opendesign_present',
    { ...tv, canvasId, assetId: ` ./assets/${filename} ` }, { auth, supportsMcpAppsUi: false });
  assert.notEqual(response.isError, true, JSON.stringify(response.structuredContent));
  const url = `/api/opentv/assets/${projectId}/${filename}/file`;
  const downloadUrl = `${url}?download=1&filename=${filename}`;
  const { createdAt } = response.structuredContent?.artifact as { createdAt: number };
  assert.ok(Number.isFinite(createdAt));
  assert.deepEqual(response.structuredContent, {
    ...tv, presented: true, canvasId, previewUrl: url, downloadUrl,
    artifact: {
      projectId, canvasId, assetId, id: `tv-asset:${projectId}:${assetId}`, kind: 'asset-video',
      title: 'Final cut', subtitle: filename, mimeType: 'video/mp4', url, downloadUrl, createdAt, updatedAt: createdAt,
    },
  });
});

test('matches UUIDs with a suffix on either side, relative paths and names without using the request as a URL', async () => {
  const key = 'clips/Final & 1.MOV';
  const ports = tvPorts({
    async getCanvasOutputs(_, input) {
      assert.deepEqual(input, { projectId: 'tv & 1' });
      return active({ assetId: assetId + '.mov', kind: 'editor', relativePath: key, name: ' assets/alternate.mov ' });
    },
  });
  for (const requested of [assetId, assetId.toUpperCase(), key, './assets/alternate.mov']) {
    const { result, workId } = await present({ ...tv, assetId: requested, projectId: 'tv & 1' }, ports);
    assert.equal(workId, 'tv & 1');
    assert.equal(result.assetId, assetId + '.mov');
    assert.equal(result.canvasId, canvasId);
    assert.equal(result.downloadUrl, '/api/opentv/assets/tv%20%26%201/clips%2FFinal%20%26%201.MOV/file?download=1&filename=Final%20%26%201.MOV');
    assert.equal((result.artifact as Record<string, unknown>).mimeType, 'video/quicktime');
  }
});

test('prefers an exact asset ID over a name alias and recovers a missing download suffix from the name', async () => {
  const ports = tvPorts({ async getCanvasOutputs() {
    return active({ assetId: 'different', kind: 'video', name: assetId },
      { assetId, kind: 'other', relativePath: assetId, name: 'preview.webp' });
  } });
  const { result } = await present(tv, ports);
  assert.equal(result.assetId, assetId);
  assert.equal((result.artifact as Record<string, unknown>).kind, 'asset-image');
  assert.equal(result.downloadUrl, `/api/opentv/assets/${projectId}/${assetId}/file?download=1&filename=preview.webp`);
});

test('loads historical raw take IDs on the resolved canvas only after an active miss', async () => {
  const calls: string[] = [];
  const ports = tvPorts({
    async getCanvasOutputs() {
      calls.push('outputs');
      return active({ assetId: 'latest', kind: 'video' });
    },
    async getCanvas(actor, input) {
      calls.push('canvas');
      assert.deepEqual(input, { projectId, canvasId });
      assert.equal(actor.workspaceId, claims.workspaceId);
      return canvas({ takes: [{}, { outputAssets: [{ id: assetId, relativePath: 'previous.mp4' }] }] });
    },
  });
  const { result } = await present(tv, ports);
  assert.deepEqual(calls, ['outputs', 'canvas']);
  assert.equal(result.assetId, assetId);

  const historyPorts = tvPorts({
    async getCanvasOutputs() {
      return active({ assetId: 'latest', kind: 'video' });
    },
    async getCanvas() {
      return canvas({ takeHistory: [{ outputAssets: [{ id: assetId, relativePath: 'history-take.mp4' }] }] });
    },
  });
  const historyRes = await present(tv, historyPorts);
  assert.equal(historyRes.result.assetId, assetId);
  assert.equal(historyRes.result.downloadUrl, `/api/opentv/assets/${projectId}/history-take.mp4/file?download=1&filename=history-take.mp4`);
  assert.equal(result.previewUrl, '/api/opentv/assets/tv-project/previous.mp4/file');
  assert.equal((result.artifact as Record<string, unknown>).title, 'previous.mp4');
});

test('reads graph outputAssets on older bridges and ignores unsafe candidate keys', async () => {
  const ports = tvPorts({ async getCanvas() {
    return canvas({ outputAssets: [{ assetId: 'track.wav', relativePath: '../x.wav', name: 'bad\0name.wav' }] });
  } });
  const { result } = await present({ ...tv, assetId: 'track.wav' }, ports);
  assert.equal(result.previewUrl, '/api/opentv/assets/tv-project/track.wav/file');
  assert.equal((result.artifact as Record<string, unknown>).kind, 'asset-audio');
});

test('rejects unsafe keys, non-media and missing outputs without inventing a URL', async () => {
  for (const key of ['../x.mp4', '/absolute.mp4', 'https://example.test/movie.mp4', 'bad\\path.mp4', 'bad\0name.mp4']) {
    const ports = tvPorts({ async getCanvasOutputs() { return active({ assetId: key, kind: 'video' }); } });
    await assert.rejects(present({ ...tv, assetId: key }, ports), { code: 'INVALID_PATH' });
  }
  await assert.rejects(present(tv, tvPorts({ async getCanvasOutputs() {
    return active({ assetId, name: 'script.txt', kind: 'text' });
  } })), { code: 'INVALID_ARGUMENT', invalid_field: 'assetId' });
  await assert.rejects(present(tv, tvPorts({
    async getCanvasOutputs() { return active(); },
    async getCanvas() { return canvas({ takes: [] }); },
  })), { code: 'NOT_FOUND', status: 404, applied: false });
  await assert.rejects(present(tv), { code: 'SERVICE_UNAVAILABLE', status: 503 });
});

test('enforces project scope and propagates bridge failures without retrying another data source', async () => {
  const failure = new CloudError('FORBIDDEN', 'Project unavailable');
  const ports = tvPorts({
    async getCanvasOutputs() { throw failure; },
    async getCanvas() { assert.fail('Access errors are not lookup misses'); },
  });
  await assert.rejects(present(tv, ports, workspaceScopes), { code: 'INSUFFICIENT_SCOPE', details: { requiredScope: 'projects:read' } });
  await assert.rejects(present(tv, ports), error => error === failure);
  await assert.rejects(present({ ...tv, projectId: '_outputs' }, ports), /OUTPUTS_NOT_A_PROJECT/);
  await assert.rejects(present({ ...tv, storyId: 'story' }, ports), /INVALID_COMBINATION/);
  await assert.rejects(present({ target: 'artifact', studio: 'tv', assetId }, ports), /projectId is required/);
});

test('preserves non-TV combination guards and workspace UUID and scope checks', async () => {
  for (const studio of ['game', 'design', 'motion', undefined]) {
    await assert.rejects(present({ target: 'artifact', projectId, assetId, ...(studio ? { studio } : {}) }), { validation_rule: 'invalid_combination', message: /INVALID_COMBINATION/ });
  }
  await assert.rejects(present({ target: 'artifact', assetId: 'file.mp4' }), { validation_rule: 'invalid_format' });
  await assert.rejects(present({ target: 'artifact', assetId }), { code: 'INSUFFICIENT_SCOPE', details: { requiredScope: 'assets:read' } });
});

test('suggests the TV call on workspace misses and preserves unrelated errors', async () => {
  const input = { target: 'artifact', assetId };
  for (const code of ['ASSET_NOT_FOUND', 'NOT_FOUND', 'FORBIDDEN'] as const) {
    const failure = new CloudError(code, 'Library failure');
    const ports = { assets: { async handleAssetsUse() { throw failure; } } };
    await assert.rejects(present(input, ports, workspaceScopes), error => {
      if (code === 'FORBIDDEN') return error === failure;
      assert.ok(error instanceof CloudError);
      assert.equal(error.code, code);
      assert.equal(error.status, 404);
      assert.equal(error.cause, failure);
      assert.ok(error.message.includes(`opendesign_present(target="artifact", studio="tv", projectId="<projectId>", assetId="${assetId}")`));
      return true;
    });
  }
});
