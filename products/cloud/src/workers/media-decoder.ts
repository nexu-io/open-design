import type { CommandResult } from '../../hyperframes.ts';
import { CloudError } from '../contracts/errors.ts';
import type { MediaIngestDeps } from './media-ingest.ts';

export async function runMediaDecoder(
  run: NonNullable<MediaIngestDeps['runFfmpegCommand']>,
  binary: 'ffprobe' | 'ffmpeg',
  args: string[],
  cwd: string,
): Promise<CommandResult> {
  let result: CommandResult;
  try {
    result = await run(binary, args, cwd, 60_000);
  } catch (cause) {
    throw new CloudError('SERVICE_UNAVAILABLE', `${binary} process failed`, { status: 503, retryable: true, cause });
  }
  if (result.signal || result.code === 126 || result.code === 127 ||
      (result.code !== 0 && /Permission denied|Cannot allocate memory|No space left on device|Input\/output error|Too many open files/i.test(result.stderr))) {
    throw new CloudError('SERVICE_UNAVAILABLE', `${binary} process failed (${result.signal ?? result.code})`, {
      status: 503, retryable: true,
    });
  }
  if (result.code !== 0) {
    const message = binary === 'ffprobe'
      ? 'File is not readable image, video, or audio media'
      : 'Media file failed decode validation';
    throw new CloudError('INVALID_ARGUMENT', message, { status: 400 });
  }
  return result;
}
