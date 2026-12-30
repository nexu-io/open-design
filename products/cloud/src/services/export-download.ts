import { Readable } from 'node:stream';
import type { StoragePort } from '../contracts/storage.ts';
import { buildContentDisposition } from '../studio/etag.ts';
import { parseByteRange } from './asset-library-service.ts';

interface DownloadFile {
  s3Key: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  etag?: string;
}

// Both render APIs resolve the job and validate its tenant-scoped key before calling this.
export async function exportDownloadResponse(request: Request, storage: StoragePort, file: DownloadFile): Promise<Response> {
  const headers = new Headers({
    'Content-Type': file.mimeType,
    'Content-Disposition': buildContentDisposition('attachment', file.filename),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (file.etag) headers.set('ETag', file.etag);
  const missing = () => Response.json({ error: 'Export file not found' }, { status: 404 });

  let size = file.sizeBytes;
  try {
    // Probe storage for HEAD so Studio can report an expired object before starting a save.
    if (request.method === 'HEAD' || !size || !storage.getObjectStreamIfExists) {
      const object = await storage.headObject(file.s3Key);
      if (!object) return missing();
      size = object.contentLength;
      if (request.method === 'HEAD') {
        headers.set('Content-Length', String(size));
        return new Response(null, { headers });
      }
    }
    let range;
    try {
      range = parseByteRange(request.headers.get('Range') ?? undefined, size);
    } catch {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    }
    const bytes = range ? `bytes=${range.start}-${range.end}` : undefined;
    const object = storage.getObjectStreamIfExists
      ? await storage.getObjectStreamIfExists(file.s3Key, bytes, request.signal)
      : await storage.getObjectStream(file.s3Key, bytes);
    if (!object) return missing();
    const { stream } = object;
    const length = range ? range.end - range.start + 1 : size;
    if (range && object.contentLength !== undefined && object.contentLength !== length) {
      stream.destroy();
      return Response.json({ error: 'Invalid export file range' }, { status: 502 });
    }
    const abort = () => stream.destroy();
    request.signal.addEventListener('abort', abort, { once: true });
    stream.once('close', () => request.signal.removeEventListener('abort', abort));
    if (request.signal.aborted) abort();
    if (range) headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
    headers.set('Content-Length', String(object.contentLength ?? length));
    // Bound the queue in chunks. Cancelling the Web stream also destroys the Node stream.
    const body = Readable.toWeb(stream, { strategy: { highWaterMark: 1 } });
    return new Response(body as ReadableStream<Uint8Array>, { status: range ? 206 : 200, headers });
  } catch {
    return Response.json({ error: 'Could not read export file' }, { status: 502 });
  }
}
