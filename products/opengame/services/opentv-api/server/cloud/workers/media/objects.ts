import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  GetObjectCommand, PutObjectCommand, UploadPartCommand, type CompletedPart,
} from '@aws-sdk/client-s3';
import { blobKey, type Storage } from '../../storage/index.ts';
import type { Sandbox } from './runtime.ts';

export interface BlobRef {
  blobSha256: string;
  contentType: string;
  sizeBytes: number;
}

async function digest(file: string, signal: AbortSignal) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk);
  return hash.digest('hex');
}

export function objects(store: Storage, Bucket: string) {
  const { client } = store;
  return {
    async put(s: Sandbox, workspaceId: string, file: string, contentType: string): Promise<BlobRef> {
      const sizeBytes = (await stat(file)).size;
      if (!sizeBytes) throw new Error('Empty media output');
      const blobSha256 = await digest(file, s.signal);
      const Key = blobKey(workspaceId, blobSha256);
      const partBytes = s.config.partBytes;
      const options = { abortSignal: s.signal };
      if (sizeBytes <= partBytes) {
        const Body = createReadStream(file, { signal: s.signal });
        try {
          await client.send(new PutObjectCommand({
            Bucket, Key, Body, ContentLength: sizeBytes, ContentType: contentType,
          }), options);
        } finally {
          Body.destroy();
        }
      } else {
        const { UploadId } = await client.send(new CreateMultipartUploadCommand({
          Bucket, Key, ContentType: contentType,
        }), options);
        if (!UploadId) throw new Error('Missing upload ID');
        const parts: CompletedPart[] = [];
        try {
          for (let start = 0; start < sizeBytes; start += partBytes) {
            const end = Math.min(start + partBytes, sizeBytes) - 1;
            const PartNumber = parts.length + 1;
            const Body = createReadStream(file, { start, end, signal: s.signal });
            try {
              const { ETag } = await client.send(new UploadPartCommand({
                Bucket, Key, UploadId, PartNumber, Body, ContentLength: end - start + 1,
              }), options);
              if (!ETag) throw new Error('Missing part receipt');
              parts.push({ PartNumber, ETag });
            } finally {
              Body.destroy();
            }
          }
          await client.send(new CompleteMultipartUploadCommand({
            Bucket, Key, UploadId, MultipartUpload: { Parts: parts },
          }), options);
        } catch (error) {
          // Still release the upload when the job deadline itself caused the failure.
          try {
            await client.send(new AbortMultipartUploadCommand({ Bucket, Key, UploadId }),
              { abortSignal: AbortSignal.timeout(10000) });
          } catch {
            // Cleanup failure must not replace the original upload error.
            throw error;
          }
          throw error;
        }
      }
      return { blobSha256, sizeBytes, contentType };
    },
    async get(s: Sandbox, workspaceId: string, sha: string, name: string) {
      const { Body, ContentLength } = await client.send(new GetObjectCommand({
        Bucket, Key: blobKey(workspaceId, sha),
      }), { abortSignal: s.signal });
      if (!Body) throw new Error('Missing media body');
      const source = Body.transformToWebStream();
      try {
        const file = await s.save(name, source, ContentLength);
        if (await digest(file, s.signal) !== sha) throw new Error('Blob digest mismatch');
        return file;
      } finally {
        if (!source.locked) await source.cancel();
      }
    },
  };
}
export type MediaObjects = ReturnType<typeof objects>;
