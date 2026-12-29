/**
 * Shared game preview CDN policy consumed by both the Studio game routes (`game-projects.ts`) and the
 * cloud game play service. These allowlists decide which third-party script hosts a game document may
 * load and which origins the served CSP advertises, so both surfaces must stay identical.
 */

/** Third-party hosts a game document may load scripts from. */
export const GAME_CDN_HOSTS: readonly string[] = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'unpkg.com'];

/** Space-separated `https://` origins used verbatim in the game CSP. */
export const GAME_CDN_ORIGINS = GAME_CDN_HOSTS.map((host) => `https://${host}`).join(' ');

/** Self-contained game entries can load bundled scripts and styles from data or blob URLs. */
export function gameScriptAndStylePolicy(playOrigins: string, entry: boolean): string {
  const embedded = entry ? ' data: blob:' : '';
  return `script-src 'self'${embedded} 'unsafe-inline' 'unsafe-eval' ${playOrigins} ${GAME_CDN_ORIGINS}; style-src 'self'${embedded} 'unsafe-inline' ${playOrigins}`;
}
