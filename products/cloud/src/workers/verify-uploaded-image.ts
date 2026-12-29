import sharp from 'sharp';
import { invalidUploadImageMessage, imageUploadLimit, imageUploadTypes } from '../../shared/mcp-image-upload.ts';
import { CloudError } from '../contracts/errors.ts';

/** Decode the staged file on worker-media before any library write, independent of extension and HTTP headers. */
export async function verifyUploadedImage(
  file: string | Buffer, bytes: number, ticket: { maxBytes: number; expectedMimeType: string | null },
) {
  if (bytes !== Number(ticket.maxBytes) || bytes < 1 || bytes > imageUploadLimit) {
    throw new CloudError('INVALID_ARGUMENT', 'Uploaded image size mismatch.', { status: 413 });
  }
  try {
    const image = sharp(file, { limitInputPixels: 64_000_000, failOn: 'warning', animated: true });
    const { format } = await image.metadata();
    if (!imageUploadTypes.includes(`image/${format}`) || ticket.expectedMimeType !== `image/${format}`) {
      throw new Error('Image type mismatch');
    }
    // Metadata alone can succeed on a truncated file. Force decoding with bounded output.
    await image.resize({ width: 1, height: 1 }).raw().toBuffer();
  } catch {
    throw new CloudError('INVALID_ARGUMENT', invalidUploadImageMessage, { status: 400 });
  }
}
