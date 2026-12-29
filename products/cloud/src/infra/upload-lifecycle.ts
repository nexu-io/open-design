import type { LifecycleRule } from '@aws-sdk/client-s3';

import { gameExportDownload } from '../../shared/game-export-download.ts';

// These temporary objects are never served as attachments. Unconfirmed uploads and
// PUTs replayed after confirmation must expire independently of the Redis ticket.
export const chatUploadPrefix = 'game-chat-staging/';

export function uploadLifecycleRules(abortIncompleteMultipartDays: number): LifecycleRule[] {
  return [
    {
      ID: 'abort-incomplete-multipart-uploads',
      Status: 'Enabled',
      Filter: { Prefix: '' },
      AbortIncompleteMultipartUpload: { DaysAfterInitiation: Math.max(1, Math.floor(abortIncompleteMultipartDays)) },
    },
    {
      ID: 'expire-staged-game-chat-files',
      Status: 'Enabled',
      Filter: { Prefix: chatUploadPrefix },
      Expiration: { Days: 1 },
    },
    {
      ID: 'expire-staged-game-exports',
      Status: 'Enabled',
      Filter: { Prefix: gameExportDownload.prefix },
      Expiration: { Days: 1 },
    },
  ];
}
