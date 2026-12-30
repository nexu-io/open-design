import assert from 'node:assert/strict';
import { it } from 'node:test';
import { UnrecoverableError } from 'bullmq';
import sharp from 'sharp';
import { GatewayError, type GatewaySubmitInput } from '../../src/services/model-gateway.ts';
import { processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import { AID, createStatefulJobDb, JID, makeJobRow, SILENT_LOGGER, VID, WID } from './media-queue-test-helpers.ts';
import { InMemoryStorage } from './worker-media-fixtures.ts';

function referenceJob(scenario: 'denied' | 'fresh' | 'expired' | 'partial', gif?: Buffer) {
  const calls: string[] = [];
  const roles = ['first_frame', 'last_frame'];
  const request = {
    modality: 'video', mode: 'text-to-video', modelId: 'magi-2',
    prompt: 'Pan across a lake', parameters: { duration: 5 },
  };
  const row = makeJobRow({
    inputPayload: {
      ...request,
      __velaRoute: 'sdk', assetName: 'Lake',
      references: roles.map((role, index) => ({
        assetId: AID, versionId: VID, sha256: String(index).repeat(64), mimeType: gif ? 'image/gif' : 'image/png', role,
      })),
      ...(scenario === 'partial' ? {
        __cachedUploadedInputs: [{ role: roles[0], remoteAssetId: 'uploaded_0' }],
      } : {}),
      ...(scenario === 'expired' ? {
        __cachedUploadedInputs: roles.map((role, index) => ({ role, remoteAssetId: `expired_${index}` })),
      } : {}),
    },
  });
  const storage = new InMemoryStorage();
  storage.getObjectBuffer = async key => {
    calls.push('read');
    return gif ?? Buffer.from(key.slice(-1));
  };
  const submissions: GatewaySubmitInput[] = [];
  const denial = new GatewayError('insufficient_balance', undefined, { status: 402, upstreamCode: 'insufficient_balance' });
  const run = () => processMediaGenerateJob({
    db: createStatefulJobDb({ row }), storage, workerId: 'test', logger: SILENT_LOGGER,
    eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
    delayJob: async () => {},
    gateway: {
      providerId: 'opendesign',
      async listMediaModels() { return []; },
      async preflightReferences(_ctx, input, cachedCount) {
        assert.equal(cachedCount, scenario === 'partial' ? 1 : 0);
        calls.push('preflight');
        assert.deepEqual(input, {
          ...request, jobId: JID,
          inputs: roles.map((role, index) => ({ role, remoteAssetId: scenario === 'partial' && index === 0 ? 'uploaded_0' : `asset_placeholder_${index}` })),
        });
        if (scenario === 'denied') throw denial;
      },
      async uploadReference(_ctx, input) {
        calls.push('upload');
        if (gif) {
          assert.equal(input.mimeType, 'image/webp');
          const meta = await sharp(input.bytes).metadata();
          assert.deepEqual([meta.width, meta.height, meta.hasAlpha], [4400, 120, true]);
          return { remoteAssetId: `uploaded_${calls.length}` };
        }
        return { remoteAssetId: `uploaded_${input.bytes.toString()}` };
      },
      async submitTask(_ctx, input) {
        calls.push('submit');
        submissions.push(input);
        if (input.inputs[0]?.remoteAssetId === 'expired_0') {
          throw new GatewayError('asset_not_found', 'Expired', { status: 404, upstreamCode: 'asset_not_found' });
        }
        return { remoteTaskId: 'accepted' };
      },
      async pollTask() { return { remoteTaskId: 'accepted', status: 'running' }; },
      async downloadOutput() { throw new Error('Unexpected download'); },
    },
  }, 'generate_media', { jobId: JID, workspaceId: WID });
  return { run, calls, row, denial, submissions, request };
}

it('persists a preflight balance refusal without reading, uploading or submitting references', async () => {
  const { run, calls, row, denial } = referenceJob('denied');
  await assert.rejects(run(), error => error instanceof UnrecoverableError && error.cause === denial);
  assert.deepEqual(calls, ['preflight']);
  assert.equal(row.state, 'failed');
  assert.equal(row.errorCode, 'insufficient_balance');
  assert.equal(row.remoteId, null);
});

it('preflights the complete request before upload and submits once with the uploaded IDs', async () => {
  const { run, calls, submissions, request } = referenceJob('fresh');
  assert.equal((await run()).state, 'polling');
  assert.deepEqual(calls, ['preflight', 'read', 'upload', 'read', 'upload', 'submit']);
  assert.deepEqual(submissions, [{
    ...request, jobId: JID,
    inputs: [
      { role: 'first_frame', remoteAssetId: 'uploaded_0' },
      { role: 'last_frame', remoteAssetId: 'uploaded_1' },
    ],
  }]);
});

it('uses cached references directly and preflights before replacing expired uploads', async () => {
  const { run, calls, submissions } = referenceJob('expired');
  assert.equal((await run()).state, 'polling');
  assert.deepEqual(calls, ['submit', 'preflight', 'read', 'upload', 'read', 'upload', 'submit']);
  assert.deepEqual(submissions.map(input => input.inputs.map(ref => ref.remoteAssetId)), [
    ['expired_0', 'expired_1'], ['uploaded_0', 'uploaded_1'],
  ]);
});

it('preflights cached IDs together with only the outstanding reference before resuming', async () => {
  const { run, calls, submissions } = referenceJob('partial');
  assert.equal((await run()).state, 'polling');
  assert.deepEqual(calls, ['preflight', 'read', 'upload', 'submit']);
  assert.deepEqual(submissions[0]?.inputs.map(ref => ref.remoteAssetId), ['uploaded_0', 'uploaded_1']);
});

it('converts non-native SDK video frames without moving their coordinates or dropping alpha', async () => {
  const pixels = Buffer.alloc(4400 * 120 * 4);
  pixels.fill(255, pixels.length / 2);
  const gif = await sharp(pixels, { raw: { width: 4400, height: 120, channels: 4 } }).gif().toBuffer();
  const { run, calls } = referenceJob('fresh', gif);
  assert.equal((await run()).state, 'polling');
  assert.deepEqual(calls, ['preflight', 'read', 'upload', 'read', 'upload', 'submit']);
});
