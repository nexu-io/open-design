import { LEGACY_API_PREFIX } from './api-paths.ts';

/** The Studio shell and the cloud Agent both use the authenticated game API on the app origin. */
export function gamePublishPath(gameId: string, resource: string, revision?: string) {
  const query = revision ? '?revision=' + encodeURIComponent(revision) : '';
  return LEGACY_API_PREFIX + '/games/' + encodeURIComponent(gameId) + '/' + resource + query;
}

export function gamePlayUrl(gameId: string, playUrl?: string, origin = globalThis.location?.origin) {
  const effectiveOrigin = origin && origin !== 'null'
    ? origin
    : (playUrl?.startsWith('/') && !playUrl.startsWith('//') ? 'http://studio.local' : undefined);
  if (!effectiveOrigin || !playUrl || !URL.canParse(playUrl, effectiveOrigin)) return undefined;
  const url = new URL(playUrl, effectiveOrigin);
  const play = '/games/' + encodeURIComponent(gameId) + '/play';
  if (url.origin !== effectiveOrigin || ![LEGACY_API_PREFIX, '/motion-api', '/cloud-api', '/api'].some(prefix =>
    url.pathname === prefix + play || url.pathname.startsWith(prefix + play + '/'))) return undefined;
  return url;
}

export function selectedGameRevision(gameId: string, playUrl?: string) {
  const params = gamePlayUrl(gameId, playUrl)?.searchParams;
  return params?.get('revision') || params?.get('rev') || undefined;
}

export const TAPTAP_ZIP_LIMIT = 64 * 1024 * 1024;

export function taptapPublishInstructions(gameId: string, origin: string, revision?: string, orientation?: string | null) {
  const url = (resource: string) => origin + gamePublishPath(gameId, resource, revision);
  return [
    `Publish game ${gameId} to TapTap China using the official TapTap CLI. Confirm the destination app and use the user's own developer sign-in. Leave agreements, qualification declarations and review submission to the user.`,
    `Download the export at ${url('export')}. Check the game file list at ${url('files')}. Wrap the exported game files in one game folder with index.html directly inside it, then ZIP that folder. Exclude export helpers absent from the game file list. On HTTP 413 or a final ZIP over 64 MiB, stop and ask the user to reduce large assets.`,
    `Play the selected game at ${url('play/')}. Use this revision for all assets. Capture gameplay from the selected export so dynamically loaded files match the entry. The mounted project can contain newer files. Screen orientation: ${orientation || 'check the game'}. Prepare a 512 × 512 icon and a titled 1920 × 1080 promo image from the game cover. Capture three distinct gameplay screenshots in the game’s native orientation.`,
    'Read the destination app’s material requirements. When a gameplay video is required, use a user-provided recording of the selected revision (MP4 or MOV, at least 15 seconds and 540 pixels on the short side). If none is available, identify the missing video for manual upload.',
    'Preflight the package before uploading. Report only the upload and binding states confirmed by TapTap.',
    'If the cloud sandbox cannot reach TapTap, access the selected export, or capture headless gameplay screenshots, report the exact blocker. Direct the user to “Download H5 package” and “Download store art” in the Publish panel. Ask the user to take any missing gameplay screenshots from the selected game and upload the files in the TapTap developer console. Never claim upload success without confirmation from TapTap.',
  ].join('\n');
}
