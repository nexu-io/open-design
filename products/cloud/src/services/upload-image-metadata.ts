import sharp from 'sharp';
import { imageUploadTypes, invalidUploadImageMessage } from '../../shared/mcp-image-upload.ts';
import { CloudError } from '../contracts/errors.ts';

const animatedWebp = 'Animated WebP is unsupported. Upload a static WebP or convert the animation to GIF.';
const tooManyFrames = 'GIF uploads are limited to 120 frames. Shorten the animation and prepare a new upload.';
export const imageValidationMessages = [animatedWebp, tooManyFrames, invalidUploadImageMessage];

// Inspect the first page before asking libvips to decode all frames. Bound the
// total canvas area as well as the per-frame overhead of tiny animations.
export async function inspectUploadImage(file: string | Buffer, expectedMimeType: string | null) {
  const metadata = await sharp(file, { limitInputPixels: 64_000_000 }).metadata().catch(() => null);
  if (!metadata || !imageUploadTypes.includes(`image/${metadata.format}`) ||
      expectedMimeType !== `image/${metadata.format}`) {
    throw new CloudError('INVALID_ARGUMENT', invalidUploadImageMessage, { status: 400 });
  }
  const { format, pages = 1, width, height, pageHeight = height } = metadata;
  if (format === 'webp' && pages > 1) throw new CloudError('INVALID_ARGUMENT', animatedWebp, { status: 400 });
  if (pages > 120) throw new CloudError('INVALID_ARGUMENT', tooManyFrames, { status: 400 });
  if (width * pageHeight * pages > 64_000_000) {
    throw new CloudError('INVALID_ARGUMENT', invalidUploadImageMessage, { status: 400 });
  }
}
