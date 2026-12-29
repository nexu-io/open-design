import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { gameExportDownload } from '../../shared/game-export-download.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import type { StoragePort } from '../contracts/storage.ts';
import type { GameBundleFiles } from './game-bundle-files.ts';
import type { GameProjectRecord } from './game-ports.ts';
import { channelExportOptions, exportGameChannel } from './game-release-tools.ts';

export type GameExportStorage = Pick<StoragePort, 'putObject' | 'presignGet' | 'deleteObject'>;

async function buildExport(files: GameBundleFiles, actor: AuthContext, game: GameProjectRecord, params: URLSearchParams) {
  const revision = params.get('revision') ?? undefined;
  if ((params.get('format') ?? 'zip') !== 'zip') {
    return exportGameChannel(files, actor, game, revision, channelExportOptions(params, game.title || game.id));
  }
  const mode = params.get('bundle') ?? 'default';
  if (mode !== 'default' && mode !== 'es2017') throw new CloudError('INVALID_ARGUMENT', 'Unsupported bundle mode.');
  const zip = await files.exportWithMeta(actor, game, revision, mode);
  return {
    data: zip.data, revision: zip.revision, bytes: zip.data.length, fileName: game.id + '.zip',
    mimeType: 'application/zip', checks: [], passed: true,
  };
}

// The route resolves the project for this actor before building or staging any bytes.
export async function gameExportReport(storage: GameExportStorage | undefined, files: GameBundleFiles,
  actor: AuthContext, game: GameProjectRecord, url: URL, signal: AbortSignal) {
  if (!storage) throw new CloudError('SERVICE_UNAVAILABLE', 'Game download storage is unavailable.');
  const { data, ...report } = await buildExport(files, actor, game, url.searchParams);
  signal.throwIfAborted();
  const key = gameExportDownload.prefix + randomUUID();
  const downloadProof = createHmac('sha256', randomBytes(32))
    .update(JSON.stringify([actor.workspaceId, actor.userId, game.id, report.revision, key])).digest('hex');
  const contentType = 'application/octet-stream';
  const remove = async () => {
    try {
      await storage.deleteObject(key);
    } catch {
      // fail-open: The bucket lifecycle rule expires abandoned objects after a day.
    }
  };
  try {
    await storage.putObject(key, data, contentType, data.length, signal);
    const downloadUrl = await storage.presignGet(key, {
      expiresInSec: gameExportDownload.lifetimeSec, cacheWindowSec: 0, gameExportProof: downloadProof,
      responseCacheControl: 'private, no-store', responseContentType: contentType,
      responseContentDisposition: 'attachment; filename="' + encodeURIComponent(report.fileName) + '"',
    });
    signal.throwIfAborted();
    gameExportDownload.request({ downloadUrl, downloadProof }, url.origin);
    setTimeout(remove, (gameExportDownload.lifetimeSec + 30) * 1000).unref();
    return { ...report, downloadUrl, downloadProof };
  } catch {
    await remove();
    throw new CloudError('STORAGE_ERROR', 'Could not issue the Game download.');
  }
}
