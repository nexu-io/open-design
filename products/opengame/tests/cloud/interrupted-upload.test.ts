import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { it } from 'node:test';
import sharp from 'sharp';
import { DEFAULT_PAT_SCOPES, type AuthContext } from '../../src/contracts/auth.ts';
import { uploadTickets } from '../../src/db/schema/blobs-assets.ts';
import { projectFiles } from '../../src/db/schema/project-files.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { workspaceBlobKey } from '../../src/infra/storage.ts';
import { handleUploadCommitJob } from '../../src/workers/media-ingest.ts';
import { AssetLibraryService } from '../../src/services/asset-library-service.ts';
import { createFakeDb, InMemoryStorage, PID_A, UID_A, WID_A } from './worker-media-fixtures.ts';

it('ODSM-038 refuses an interrupted PNG and queues only the complete replacement ticket', async () => {
  const storage = new InMemoryStorage();
  const png = await sharp({ create: { width: 8, height: 4, channels: 3, background: 'blue' } }).png().toBuffer();
  const auth: AuthContext = {
    userId: UID_A, workspaceId: WID_A, role: 'editor', scopes: [...DEFAULT_PAT_SCOPES],
    authMode: 'dev', authMethod: 'dev_bypass',
  };
  const project = { id: PID_A, workspaceId: WID_A, trashed: false, currentVersionNumber: 1, currentHistorySeq: 1 };
  const issued: Record<string, unknown>[] = [];
  type Commit = Parameters<typeof handleUploadCommitJob>[1];
  const queued: Commit[] = [];
  const queues = {
    async enqueueMediaIngest(name: string, payload: unknown) {
      assert.equal(name, 'upload_commit');
      queued.push(payload as Commit);
      return {} as never;
    },
  };
  const db = createFakeDb({ selectQueue: [[project], [project]], onInsert(table, values) {
    assert.equal(table, uploadTickets);
    issued.push(values as Record<string, unknown>);
    return [values];
  } });
  const issuer = new AssetLibraryService({ db, storage, queues });
  const issue = () => issuer.createUploadTicket(auth, {
    filename: 'qa38.png', purpose: 'project_asset', targetProjectId: PID_A, targetPath: 'assets/qa38.png',
    mimeType: 'image/png', sizeBytes: png.length,
  });
  const first = await issue();
  const partial = Readable.from((async function* () {
    yield png.subarray(0, png.length / 2);
    throw new Error('Connection interrupted');
  })());
  await assert.rejects(storage.putObject(first.s3StagingKey, partial, 'image/png'), /interrupted/);
  assert.equal(await storage.headObject(first.s3StagingKey), null);
  const trace: string[] = [];
  const confirm = (index: number, uploadId: string) => new AssetLibraryService({
    db: createFakeDb({ selectQueue: [[issued[index]], [issued[index]]], trace }), storage, queues,
  }).confirmUploadTicket(auth, uploadId);
  await assert.rejects(confirm(0, first.uploadId), { code: 'INVALID_ARGUMENT', applied: false });
  assert.deepEqual(trace, []);
  assert.equal(queued.length, 0);

  const retry = await issue();
  assert.notEqual(retry.uploadId, first.uploadId);
  await storage.putObject(retry.s3StagingKey, png, 'image/png');
  assert.equal((await confirm(1, retry.uploadId)).state, 'queued');
  assert.deepEqual(queued.map(job => job.uploadId), [retry.uploadId]);

  const files: { path: string; sha256: string }[] = [];
  await handleUploadCommitJob({
    db: createFakeDb({
      selectQueue: [[{ ...issued[1], state: 'uploaded' }], [project], [], [{ maxVer: 1 }], [{ maxSeq: 1 }]],
      onInsert(table, values) {
        if (table === projectFiles) files.push(values as typeof files[number]);
        return [values];
      },
    }),
    storage, workerId: 'upload-38', eventBus: { publish: async () => 1 },
    logger: createLogger({ sink: () => {} }),
    applyBlobDeltas: async () => {},
    probeMedia: async () => ({
      modality: 'image', mimeType: 'image/png', extension: 'png', sizeBytes: png.length, width: 8, height: 4,
    }),
  }, queued[0]);
  assert.deepEqual(files.map(file => file.path), ['assets/qa38.png']);
  assert.equal(await storage.headObject(retry.s3StagingKey), null);
  const bytes = await storage.getObjectBuffer(workspaceBlobKey(WID_A, files[0].sha256));
  assert.deepEqual(bytes, png);
  assert.equal((await sharp(bytes).raw().toBuffer()).length, 8 * 4 * 3);
});
