import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { PublishBundle } from '../../../gateway/web-publish-bundle.ts';
import type { StoragePort } from '../../contracts/storage.ts';
import { MotionShareStorage } from '../motion-share-storage.ts';
import { apiUrl } from '../../../shared/api-paths.ts';
import { HtmlCommunityError } from './policy.ts';
import type { HtmlArtifactPublisherPort, PublishedHtmlSnapshot } from './ports.ts';

const PROFILE_MEDIA_PREFIX = 'html-community/media';
const MAX_PROFILE_MEDIA_BYTES = 4 * 1024 * 1024;

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

function matchesImageMagicBytes(bytes: Buffer, mime: string): boolean {
  if (bytes.byteLength < 12) return false;
  if (mime === 'image/png') {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  if (mime === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === 'image/gif') {
    const head = bytes.subarray(0, 6).toString('ascii');
    return head === 'GIF87a' || head === 'GIF89a';
  }
  if (mime === 'image/webp') {
    return bytes.subarray(0, 4).toString('ascii') === 'RIFF'
      && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

function computeBundleFingerprint(
  entryPath: string,
  files: ReadonlyArray<{ file: string; data: Buffer }>,
): string {
  const hash = createHash('sha256');
  hash.update(`entry:${entryPath}\0`);
  const sorted = [...files].sort((a, b) => a.file.localeCompare(b.file));
  for (const f of sorted) {
    hash.update(`file:${f.file}:${f.data.byteLength}\0`);
    hash.update(f.data);
  }
  return hash.digest('hex');
}

export function createCloudHtmlArtifactPublisher(options: {
  shareOrigin: string;
  shareShellOrigin?: string | null;
  trustedOrigins?: readonly string[];
  storage?: Pick<StoragePort, 'putBlobIfAbsent' | 'getObjectBuffer' | 'headObject'>;
  dataDir?: string;
}): HtmlArtifactPublisherPort {
  const shareOrigin = new URL(options.shareOrigin).origin;
  const shareShellOrigin = options.shareShellOrigin ? new URL(options.shareShellOrigin).origin : null;
  const trustedOrigins = new Set<string>([
    shareOrigin,
    ...(shareShellOrigin ? [shareShellOrigin] : []),
    ...(options.trustedOrigins ?? []).map((u) => new URL(u).origin),
  ]);

  const dataDir = options.dataDir ?? path.join(process.cwd(), '.html-community-snapshots');
  const snapshotStorage = options.storage
    ? new MotionShareStorage({ storage: options.storage })
    : new MotionShareStorage({ dataDir });
  const mediaRootDir = path.join(dataDir, PROFILE_MEDIA_PREFIX);

  return {
    shareOrigin,
    shareShellOrigin,

    async publishBundle(input): Promise<PublishedHtmlSnapshot> {
      const files: Array<{ file: string; data: Buffer }> = [];
      let totalBytes = 0;
      for (const [relPath, rawBytes] of input.files.entries()) {
        const buf = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes);
        totalBytes += buf.byteLength;
        files.push({ file: relPath, data: buf });
      }
      if (files.length === 0) {
        throw new HtmlCommunityError(400, 'EMPTY_BUNDLE', 'HTML bundle contains no publishable files.');
      }

      const contentFingerprint = computeBundleFingerprint(input.entryPath, files);
      const bundle: PublishBundle = {
        kind: 'design',
        targetId: input.slug,
        entryPath: input.entryPath,
        files,
        fileCount: files.length,
        totalBytes,
        bundledAssetCount: files.length,
        contentFingerprint,
        sizeBreakdown: {
          originalBytes: totalBytes,
          totalBytes,
          savedBytes: 0,
          optimizedGlbCount: 0,
          optimizedRasterCount: 0,
          topFiles: files
            .slice()
            .sort((a, b) => b.data.byteLength - a.data.byteLength)
            .slice(0, 5)
            .map((f) => ({ file: f.file, bytes: f.data.byteLength })),
          advisories: [],
        },
      };
      await snapshotStorage.save(bundle, { entryPath: input.entryPath });

      const shareUrl = `${shareOrigin}/share/html/${encodeURIComponent(input.slug)}/`;
      return {
        snapshotRevision: contentFingerprint,
        contentFingerprint,
        shareUrl,
        previewUrl: shareUrl,
        entryPath: input.entryPath,
        fileCount: files.length,
        totalBytes,
      };
    },

    readSnapshotFile(snapshotRevision, relativePath, maxBytes) {
      return snapshotStorage.read(snapshotRevision, relativePath, maxBytes);
    },

    async uploadProfileMedia(input) {
      const mime = input.mime.trim().toLowerCase();
      const ext = MIME_TO_EXT[mime];
      if (!ext) {
        throw new HtmlCommunityError(400, 'INVALID_MEDIA_TYPE', 'Only PNG, JPEG, WebP, and GIF images are supported');
      }
      if (input.bytes.byteLength === 0 || input.bytes.byteLength > MAX_PROFILE_MEDIA_BYTES) {
        throw new HtmlCommunityError(413, 'PAYLOAD_TOO_LARGE', 'Profile image must be under 4 MB');
      }
      if (!matchesImageMagicBytes(input.bytes, mime)) {
        throw new HtmlCommunityError(400, 'INVALID_MEDIA_CONTENT', 'Uploaded file content does not match declared image MIME type');
      }

      const sha256 = createHash('sha256').update(input.bytes).digest('hex');
      const key = `${sha256}.${ext}`;
      const storageKey = `${PROFILE_MEDIA_PREFIX}/${key}`;

      try {
        if (options.storage) {
          await options.storage.putBlobIfAbsent(storageKey, input.bytes, mime, '*');
        } else if (mediaRootDir) {
          await mkdir(mediaRootDir, { recursive: true });
          const temporary = path.join(mediaRootDir, randomUUID());
          try {
            await writeFile(temporary, input.bytes);
            await rename(temporary, path.join(mediaRootDir, key));
          } catch (error) {
            await rm(temporary, { force: true });
            throw error;
          }
        } else {
          throw new Error('Profile media storage is unavailable');
        }
      } catch {
        throw new HtmlCommunityError(500, 'MEDIA_WRITE_FAILED', 'Could not save profile image');
      }

      return {
        key,
        url: apiUrl(`html-community/media/${key}`),
      };
    },

    async readProfileMedia(key) {
      const match = /^([a-f0-9]{64})\.(png|jpg|webp|gif)$/.exec(key);
      if (!match) return null;
      const contentType = EXT_TO_MIME[match[2]!] ?? 'application/octet-stream';
      const storageKey = `${PROFILE_MEDIA_PREFIX}/${key}`;

      if (options.storage) {
        if (!(await options.storage.headObject(storageKey))) return null;
        const bytes = await options.storage.getObjectBuffer(storageKey);
        return { bytes, contentType };
      }
      try {
        const bytes = await readFile(path.join(mediaRootDir, key));
        return { bytes, contentType };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },

    isTrustedShareUrl(rawUrl) {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
        if (!trustedOrigins.has(parsed.origin)) return false;
        return /^\/(?:share\/(?:html|design|game|motion)\/|s\/|p\/)/.test(parsed.pathname);
      } catch {
        // fail-open: unparseable URL fails trusted-origin check
        return false;
      }
    },
  };
}
