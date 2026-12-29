import { assetUploadMessage, parseAssetUploadMessage } from '../../../../../studio/src/i18n/assetUploadMessages.ts';
import type { Translate } from '../../../../../studio/src/i18n/manifest.ts';

export function systemMessage(message: string, t: Translate) {
  const upload = parseAssetUploadMessage(message);
  if (upload) return assetUploadMessage(upload, t);
  // The composer supplies formatted filenames and diagnostics. Translate only
  // the surrounding sentence, even when a filename is also a catalog key.
  const failed = /^(\d+) files were not uploaded: (.+?)(, and more)?$/s.exec(message);
  if (failed) {
    const [, count, files, more] = failed;
    return more
      ? t('{count} files were not uploaded: {files}, and more', { count, files })
      : t('{count} files were not uploaded: {files}', { count, files });
  }
  const limit = /^A message can carry (\d+) files; (\d+) more were not added$/.exec(message);
  if (limit) return t('A message can carry {max} files; {count} more were not added', { max: limit[1], count: limit[2] });
  return t(message);
}
