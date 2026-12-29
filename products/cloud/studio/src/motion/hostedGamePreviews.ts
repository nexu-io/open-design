declare const __HOSTED_GAME_PREVIEW_URLS__: Record<string, string> | undefined;

const hostedGamePreviews = new Map<string, string>(
  typeof __HOSTED_GAME_PREVIEW_URLS__ !== 'undefined' ? Object.entries(__HOSTED_GAME_PREVIEW_URLS__) : [],
);

export function hostedGamePreviewUrl(id: string): string | undefined {
  return hostedGamePreviews.get(id);
}
