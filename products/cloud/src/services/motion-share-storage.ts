import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { PublishBundle } from '../../gateway/web-publish-bundle.ts';
import { isSha256Hex } from '../../shared/project-validation.ts';
import type { V2WorkType } from '../../tracking/v2/enums.ts';
import { CloudError } from '../contracts/errors.ts';
import type { StoragePort } from '../contracts/storage.ts';
import { getMimeType } from '../studio/etag.ts';

const prefix = 'motion-share-snapshots';
const META_FILENAME = '.od-share-meta.json';
const missing = () => new CloudError('NOT_FOUND', 'Motion preview file was not found.');

// Opaque keys keep object names, including case and Unicode, identical on S3 and local filesystems.
const fileKey = (name: string) => createHash('sha256').update(name).digest('hex');

export interface SnapshotShareMeta {
  entryPath?: string;
  workType?: V2WorkType;
}

type SnapshotBackend = { storage: Pick<StoragePort, 'putBlobIfAbsent' | 'getObjectBuffer' | 'headObject'> } | { dataDir: string };

export class SnapshotFileTooLarge extends Error {}

export class MotionShareStorage {
  private readonly backend: SnapshotBackend;
  constructor(backend: SnapshotBackend) { this.backend = backend; }

  async save(bundle: PublishBundle, meta?: SnapshotShareMeta) {
    const revision = bundle.contentFingerprint;
    if (!isSha256Hex(revision)) throw new Error('Invalid Motion snapshot digest.');
    const metaPayload = Buffer.from(
      JSON.stringify({
        entryPath: meta?.entryPath ?? bundle.entryPath,
        ...(meta?.workType ? { workType: meta.workType } : {}),
      }),
      'utf8',
    );
    const entries = [...bundle.files, { file: META_FILENAME, data: metaPayload }];
    if ('storage' in this.backend) {
      for (const file of entries) {
        await this.backend.storage.putBlobIfAbsent([prefix, revision, fileKey(file.file)].join('/'), file.data, getMimeType(file.file), '*');
      }
      return;
    }
    const root = path.join(this.backend.dataDir, prefix);
    await mkdir(root, { recursive: true });
    const temp = await mkdtemp(path.join(root, '.staging-'));
    try {
      for (const file of entries) await writeFile(path.join(temp, fileKey(file.file)), file.data, { flag: 'wx' });
      try { await rename(temp, path.join(root, revision)); }
      catch (e) {
        if (!['ENOTEMPTY', 'EEXIST'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      }
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }

  async read(revision: string, name: string, maxBytes?: number) {
    if (!isSha256Hex(revision)) throw missing();
    const key = [prefix, revision, fileKey(name)].join('/');
    if ('storage' in this.backend) {
      const head = await this.backend.storage.headObject(key);
      if (!head) throw missing();
      if (maxBytes !== undefined && head.contentLength > maxBytes) throw new SnapshotFileTooLarge();
      return this.backend.storage.getObjectBuffer(key);
    }
    try {
      const file = path.join(this.backend.dataDir, key);
      if (maxBytes !== undefined && (await stat(file)).size > maxBytes) throw new SnapshotFileTooLarge();
      return await readFile(file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw missing();
      throw e;
    }
  }

  async readMeta(revision: string): Promise<SnapshotShareMeta | null> {
    try {
      const buf = await this.read(revision, META_FILENAME);
      const parsed = JSON.parse(buf.toString('utf8')) as Record<string, unknown>;
      return {
        ...(typeof parsed.entryPath === 'string' && parsed.entryPath ? { entryPath: parsed.entryPath } : {}),
        ...(typeof parsed.workType === 'string' && parsed.workType ? { workType: parsed.workType as V2WorkType } : {}),
      };
    } catch (error) {
      if (error instanceof CloudError && error.status === 404) return null;
      throw error;
    }
  }
}
