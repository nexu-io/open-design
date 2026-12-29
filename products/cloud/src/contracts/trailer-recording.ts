import type { RenderExportPayloadMap } from './jobs.ts';

export type TrailerDelivery = RenderExportPayloadMap['game_trailer_scoped'];
export const TRAILER_ENDPOINT = '/internal/trailer-recording';
export const TRAILER_COVER_EXTENSIONS = ['.jpg', '.jpeg', '.webp', '.png'] as const;
export const TRAILER_REQUEST_TIMEOUT_MS = 120_000;
export const MAX_TRAILER_FILE = 64 * 1024 * 1024;

// A private, single-attempt interface. It deliberately has no bucket, key, URL, list or delete operation.
export interface TrailerRecorder {
  readonly runId: string;
  readonly gameId: string;
  readonly mode: RenderExportPayloadMap['game_trailer_record']['mode'];
  readonly files: readonly string[];
  read(relative: string): Promise<Buffer>;
  submit(output: {
    clips: readonly { index: number; bytes: Buffer }[];
    cover: { extension: string; bytes: Buffer };
    hasAudio: boolean;
  }): Promise<void>;
  fail(): Promise<void>;
}
