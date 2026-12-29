import { hostedGamePreviewUrl } from '../hostedGamePreviews';

const previewDirectory = 'library/game-previews/';
const draftPreviews = new Set(
  import.meta.env.DEV ? Object.keys(import.meta.glob('../../../../library/game-previews/*.mp4')) : [],
);

export function resolveGamePreviewUrl(id: string, options?: { allowDevDrafts?: boolean }): string | undefined {
  const filename = `${id}.mp4`;
  const path = previewDirectory + filename;
  const allowDevDrafts = options?.allowDevDrafts ?? import.meta.env.DEV;
  return hostedGamePreviewUrl(id) ?? (allowDevDrafts && draftPreviews.has(`../../../../${path}`) ? `/game-preview-drafts/${filename}` : undefined);
}

export function gamePreviewUrl(id: string) {
  return resolveGamePreviewUrl(id);
}
