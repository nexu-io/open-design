import { validGifFps, validGifLoop } from '../../shared/gif-export.ts';
import { projectPath } from '../../shared/project-validation.ts';
import { CloudError } from '../contracts/errors.ts';

export function exportCompositionPath(format: string, path?: string): string {
  try {
    const entry = path?.trim() || 'index.html';
    return projectPath(format === 'gif' && entry.startsWith('./') ? entry.slice(2) : entry);
  } catch (error) {
    throw new CloudError('INVALID_PATH', error instanceof Error ? error.message : 'Invalid compositionPath', {
      status: 400, applied: false,
    });
  }
}

export function validateGifOptions(format: string, options: Record<string, unknown>): void {
  const { gifLoop, fps } = options;
  if (gifLoop !== undefined && (format !== 'gif' || !validGifLoop(gifLoop))) {
    throw new CloudError('INVALID_ARGUMENT', 'gifLoop requires GIF and an integer from 0 to 65535.', { applied: false });
  }
  if (format !== 'gif') return;
  if (fps !== undefined && !validGifFps(fps)) {
    throw new CloudError('INVALID_ARGUMENT', 'GIF frame rate must be between 1 and 240 fps.', { applied: false });
  }
  for (const key of ['crf', 'videoBitrate', 'audioBitrate', 'videoCodec', 'proresProfile', 'keyframeIntervalSeconds', 'maxBitrate', 'bufferSize']) {
    if (options[key] !== undefined) {
      throw new CloudError('INVALID_ARGUMENT', `${key} is not supported for GIF exports.`, { applied: false });
    }
  }
}
