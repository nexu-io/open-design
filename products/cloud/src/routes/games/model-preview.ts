import { randomUUID } from 'node:crypto';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { CloudDataOwner } from '../../../shared/cloud-data-dir.ts';
import type { AuthEnv } from '../../auth/index.ts';
import { hasScope } from '../../contracts/auth.ts';
import { isCloudError } from '../../contracts/errors.ts';
import type { AppConfig } from '../../infra/config.ts';
import type { StoragePort } from '../../contracts/storage.ts';
import type { AssetLibraryService } from '../../services/asset-library-service.ts';

type File = { upload: string } | { chatId?: string; rootId?: string; rootKey: string; path: string };
export type ReadModelFile = (owner: CloudDataOwner, file: File, limit: number) => Promise<Buffer | undefined>;
type Dependencies = {
  auth: MiddlewareHandler<AuthEnv>;
  appOrigin: string;
  frameOrigin?: string;
  excludedOrigins: (string | undefined)[];
  assets: Pick<AssetLibraryService, 'openAssetVersionFile'>;
  storage: Pick<StoragePort, 'putObject' | 'presignGet' | 'deleteObject'>;
  read: ReadModelFile;
  allow(owner: string): Promise<boolean>;
  cleanupFailed(): void;
};

const limit = 48 * 1024 ** 2;
const lifetime = 90;

export function modelPreviewExcludedOrigins(config: Pick<AppConfig,
  'PREVIEW_PUBLIC_ORIGIN' | 'APP_GAME_PREVIEW_ORIGIN' | 'WEB_PUBLISH_PUBLIC_ORIGIN' | 'S3_PUBLIC_ENDPOINT' | 'S3_ENDPOINT'>) {
  return [config.PREVIEW_PUBLIC_ORIGIN, config.APP_GAME_PREVIEW_ORIGIN, config.WEB_PUBLISH_PUBLIC_ORIGIN,
    config.S3_PUBLIC_ENDPOINT ?? config.S3_ENDPOINT];
}

function conversationFile(path: string): File | undefined {
  const upload = /^\/super-agent\/uploads\/([\w-]+)(?:\?.*)?$/.exec(path);
  if (upload) return { upload: upload[1] };
  const prefix = '/super-agent/file-content?';
  if (!path.startsWith(prefix)) return;
  const params = new URLSearchParams(path.slice(prefix.length));
  const chatId = params.get('chatId') || undefined;
  const rootId = params.get('rootId') || undefined;
  const file = params.get('path');
  if (params.get('raw') !== '1' || !file || (!chatId && !rootId)) return;
  return { chatId, rootId, rootKey: params.get('rootKey') ?? '', path: file };
}

export function modelPreviewTickets(deps: Dependencies) {
  const app = new Hono<AuthEnv>();
  const frame = deps.frameOrigin && new URL(deps.frameOrigin);
  const enabled = frame && frame.protocol === 'https:' && frame.href === frame.origin + '/' &&
    ![deps.appOrigin, ...deps.excludedOrigins].some(value => value && new URL(value).origin === frame.origin);
  app.post('/model-preview-ticket', deps.auth, bodyLimit({ maxSize: 16384 }), async c => {
    c.header('Cache-Control', 'private, no-store');
    if (!frame || !enabled) return c.body(null, 204);
    const auth = c.get('auth');
    if (auth?.authMethod !== 'session_cookie' || c.req.header('origin') !== deps.appOrigin ||
        (c.req.header('sec-fetch-site') ?? 'same-origin') !== 'same-origin') return c.body(null, 403);
    let path: unknown;
    try {
      path = (await c.req.json())?.path;
    } catch (error) {
      if (error instanceof SyntaxError) return c.body(null, 400);
      throw error;
    }
    if (typeof path !== 'string') return c.body(null, 400);
    const asset = /^\/assets\/([\w-]+)\/versions\/([\w-]+)\/(?:file|media)(?:\?.*)?$/.exec(path);
    const file = conversationFile(path);
    if (!file && !asset) return c.body(null, 400);
    if (!hasScope(auth, asset ? 'assets:read' : 'projects:read')) return c.body(null, 403);
    const { workspaceId, userId } = auth;
    if (!await deps.allow(workspaceId + ':' + userId)) return c.body(null, 429);
    let bytes: Buffer | undefined;
    if (asset) {
      const opened = await deps.assets.openAssetVersionFile(auth, { assetId: asset[1], versionId: asset[2] },
        { maxBytes: limit, allowTrash: false, moveToShelf: false });
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of opened.body) {
        size += chunk.length;
        if (size > limit) return c.body(null, 413);
        chunks.push(chunk);
      }
      bytes = Buffer.concat(chunks);
    } else if (file) {
      try {
        bytes = await deps.read({ workspaceId, userId }, file, limit);
      } catch (error) {
        if (!(error instanceof Error) || isCloudError(error)) throw error;
        // The legacy bridge puts file and conversation codes in plain Error objects.
        // Translate them once here, including failures from agent.get before root resolution.
        switch (error.message) {
          case 'INVALID_FILE_PATH':
          case 'INVALID_FILE_ROOT': return c.body(null, 400);
          case 'UNAUTHORIZED_FILE_ROOT': return c.body(null, 403);
          case 'CONVERSATION_NOT_FOUND':
          case 'UPLOAD_NOT_FOUND':
          case 'FILE_NOT_FOUND':
          case 'FILE_ROOT_NOT_FOUND': return c.body(null, 404);
          case 'GAME_FILES_UNAVAILABLE': return c.body(null, 503);
          default: throw error;
        }
      }
    }
    if (!bytes?.length || bytes.length > limit) return c.body(null, 404);

    // Never sign a durable library or conversation key. The bucket lifecycle
    // expires this private prefix even if a replica stops before cleanup.
    const key = 'model-previews/' + randomUUID();
    const remove = () => deps.storage.deleteObject(key).catch(deps.cleanupFailed);
    try {
      await deps.storage.putObject(key, bytes, 'application/octet-stream', bytes.length, c.req.raw.signal);
      const downloadUrl = await deps.storage.presignGet(key, {
        expiresInSec: lifetime, cacheWindowSec: 0, responseContentDisposition: 'attachment',
      });
      // A virtual-hosted bucket can differ from the configured storage endpoint.
      if (new URL(downloadUrl).origin === frame.origin) {
        await remove();
        return c.body(null, 204);
      }
      setTimeout(remove, (lifetime + 30) * 1000).unref();
      return c.json({ frameUrl: frame.origin + '/model-preview/v1/index.html', downloadUrl });
    } catch (error) {
      await remove();
      throw error;
    }
  });
  return app;
}
