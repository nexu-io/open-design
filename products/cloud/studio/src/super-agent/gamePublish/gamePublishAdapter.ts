/**
 * Real calls the publish wizard makes.
 *
 * - publishGameLink: the same OpenDesign Cloud publish the toolbar "Share" button uses
 *   (webPublishClient, targetKind 'game'). Returns the real public URL or throws.
 * - Packages are built in the browser (gamePackage.ts).
 *
 * Not connected (needs a local service or backend, so the wizard sends the user to the official
 * console instead and records only what the user says they did):
 *  - detecting WeChat / Douyin / QQ developer tools on the machine (see devTools.ts);
 *  - converting the game into a WeChat / Douyin / QQ Mini Game project and uploading it
 *    (miniprogram-ci `ci.upload`, `cli upload`, tt-minigame-ide-cli `tmg upload`);
 *  - itch.io `butler push`, Telegram bot creation, review-status callbacks.
 */
import type { GamePublishPackageState } from './gamePublishStore';
import { hasUnsavedRemixChanges, remixEditRevision, resolveRemixOutputRevision } from '../../motion/game/remixSaveQueue';
import { webPublishClient, webPublishErrorKind } from '../../components/webPublishClient';

export interface GamePublishLinkTarget {
  /** Game ID used by the toolbar Share button. */
  targetId: string;
  filePath?: string;
  revision?: string;
  embedUrl?: string;
  title?: string;
}

export interface GamePublishLinkError {
  message: string;
  /** The user must sign in to OpenDesign first. */
  authRequired: boolean;
}

export async function publishGameLink(
  target: GamePublishLinkTarget,
  deployMode: 'publish' | 'resume' = 'publish',
): Promise<{ url: string; updated: boolean }> {
  const revision = hasUnsavedRemixChanges(target.targetId)
    ? await resolveRemixOutputRevision(target.targetId, target.revision)
    : remixEditRevision(target.targetId, target.revision);
  const pinRevision = Boolean(target.revision && revision === target.revision);
  const published = await webPublishClient.publish('game', target.targetId, {
    filePath: target.filePath,
    ...(revision ? { revision, ...(pinRevision ? { pinRevision: true } : {}) } : {}),
    embedUrl: target.embedUrl,
    deployMode,
    name: target.title,
  });
  if (!published.url) throw new Error('Published, but no link came back');
  return { url: published.url, updated: published.updated };
}

export function describeLinkError(error: unknown): GamePublishLinkError {
  const authRequired = webPublishErrorKind(error) === 'auth_required';
  return { message: error instanceof Error ? error.message : String(error), authRequired };
}

export function isCleanPackage(pkg?: GamePublishPackageState) {
  return pkg?.state === 'ready' && !pkg.result?.checks.some(check => check.tone === 'fail');
}
