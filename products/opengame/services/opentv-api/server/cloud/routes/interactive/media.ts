import { createHash } from 'node:crypto';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import JSZip from 'jszip';
import type { Pool, PoolClient } from 'pg';
import type { InteractiveStoryDocument as Story } from '../../../../../../packages/opentv-shared/interactive-types.ts';
import { renderInteractivePlayerHtml } from './player.ts';
import { portableJson, sanitizeStoryForPublicExport } from './public-story.ts';
import { createStoryFromTemplate, INTERACTIVE_TEMPLATES } from '../../../../../../packages/opentv-shared/interactive-templates.ts';
import { blobKey } from '../../storage/index.ts';
import { stores } from '../assets/media.ts';
import { bucketOf } from '../assets/objects.ts';

const MAX_INTERACTIVE_SHARE_BYTES = 50 * 1024 * 1024;
const MAX_INTERACTIVE_SHARE_FILES = 500;
const exportMediaExtensions = new Map(Object.entries({
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv',
  'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/flac': 'flac',
}));

export function fail(status: 400 | 403 | 404 | 409 | 413 | 422, code: string): never {
  throw Object.assign(new Error(code), { status, code });
}

export function storeFor(db: Pool) {
  const store = stores.get(db);
  if (!store) throw new Error('Missing application storage');
  return store;
}

// Cloud paths are opaque project asset IDs. A URL returned for editing is never
// authority to fetch media or to include it in a publication.
// Only bundled storyboard frames may embed SVG. Do not try to sanitize XML supplied by a user.
const frames = new Set(INTERACTIVE_TEMPLATES.flatMap(t =>
  createStoryFromTemplate(t.id, { projectId: 'builtin' }).nodes.map(n => n.media.url)));

function inlineImage(value: string) {
  if (frames.has(value) || /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(value)) return value;
  fail(422, 'project_asset_required');
}

interface Blob {
  sha: string;
  size: number;
}

export async function resolveMedia(db: Pool | PoolClient, ws: string, story: Story, playback = false) {
  const slots = new Map<string, Array<(url?: string) => void>>();
  function bind(path: string | undefined, url: string | undefined, set: (url?: string) => void) {
    if (!path || path.startsWith('data:')) {
      const source = path || url;
      if (source) set(inlineImage(source));
      return;
    }
    const entries = slots.get(path) ?? [];
    entries.push(set);
    slots.set(path, entries);
    set(undefined);
  }
  bind(story.coverAssetPath, story.coverUrl, url => { story.coverUrl = url; });
  if (!playback) for (const member of story.cast ?? []) {
    bind(member.referenceAssetPath, member.referenceUrl, url => { member.referenceUrl = url; });
  }
  for (const node of story.nodes) {
    for (const media of [node.media, playback ? undefined : node.media.previousMedia]) {
      if (!media) continue;
      bind(media.assetPath, media.url, url => { media.url = url; });
      bind(media.posterPath, media.posterUrl, url => { media.posterUrl = url; });
      bind(media.audioPath, media.audioUrl, url => { media.audioUrl = url; });
      if (playback) {
        delete media.assetPath;
        delete media.posterPath;
        delete media.audioPath;
      }
    }
  }
  if (playback) delete story.coverAssetPath;
  if (slots.size > MAX_INTERACTIVE_SHARE_FILES) fail(413, 'too_many_assets');
  const blobs = new Map<string, Blob>();
  if (slots.size) {
    const { rows } = await db.query(`SELECT a.asset_id, b.sha256, b.size_bytes FROM tv_project_assets a
      JOIN tv_workspace_blobs b ON b.workspace_id=a.workspace_id AND b.sha256=a.blob_sha256
      WHERE a.workspace_id=$1 AND a.project_id=$2 AND a.asset_id=ANY($3::text[])`,
      [ws, story.projectId, [...slots.keys()]]);
    if (rows.length !== slots.size) fail(404, 'asset_not_found');
    for (const row of rows) blobs.set(row.asset_id, { sha: row.sha256, size: Number(row.size_bytes) });
  }
  return {
    references: [...slots.values()].reduce((n, setters) => n + setters.length, 0),
    blobs: [...new Map([...blobs.values()].map(b => [b.sha, b])).values()],
    assign(urls: Map<string, string>) {
      for (const [path, setters] of slots) for (const set of setters) set(urls.get(blobs.get(path)!.sha));
    },
  };
}

export function manifest(story: Story) {
  return portableJson(sanitizeStoryForPublicExport(story));
}

// Multipart uploads may reach S3 as application/octet-stream. Derive a
// portable extension from the bytes, never from a user-supplied filename.
function mediaType(bytes: Buffer, type?: string) {
  const mime = type?.split(';')[0].trim().toLowerCase();
  if (mime && mime !== 'application/octet-stream' && mime !== 'binary/octet-stream') return mime;
  const tag = bytes.toString('latin1', 0, 12);
  if (tag.startsWith('ftyp', 4)) return tag.startsWith('M4A', 8) ? 'audio/mp4' : 'video/mp4';
  if (tag.startsWith('RIFF') && tag.endsWith('WEBP')) return 'image/webp';
  if (tag.startsWith('RIFF') && tag.endsWith('WAVE')) return 'audio/wav';
  if (tag.startsWith('GIF8')) return 'image/gif';
  if (tag.startsWith('ID3')) return 'audio/mpeg';
  if (tag.startsWith('OggS')) return 'audio/ogg';
  const prefix = bytes.toString('hex', 0, 8);
  if (prefix === '89504e470d0a1a0a') return 'image/png';
  if (prefix.startsWith('ffd8ff')) return 'image/jpeg';
  if (prefix.startsWith('1a45dfa3')) return 'video/webm';
  return '';
}

export async function offline(db: Pool, ws: string, story: Story, format: 'zip' | 'html') {
  const media = await resolveMedia(db, ws, story, true);
  const zip = new JSZip();
  const inline: Record<string, string> = {};
  const urls = new Map<string, string>();
  if (media.blobs.reduce((total, b) => total + b.size, 0) > MAX_INTERACTIVE_SHARE_BYTES) fail(413, 'export_too_large');
  if (media.blobs.length) {
    const store = storeFor(db);
    const Bucket = await bucketOf(store);
    for (const { sha, size } of media.blobs) {
      const { Body, ContentType, ContentLength } = await store.client.send(new GetObjectCommand({
        Bucket, Key: blobKey(ws, sha), Range: 'bytes=0-' + size,
      }), { abortSignal: AbortSignal.timeout(30000) });
      if (!Body || ContentLength !== size) {
        await Body?.transformToWebStream().cancel();
        fail(422, 'invalid_asset');
      }
      const bytes = Buffer.from(await Body.transformToByteArray());
      if (createHash('sha256').update(bytes).digest('hex') !== sha) fail(422, 'invalid_digest');
      const mime = mediaType(bytes, ContentType);
      const extension = exportMediaExtensions.get(mime);
      if (!extension) fail(422, 'unsupported_media');
      const path = 'assets/' + sha + '.' + extension;
      urls.set(sha, path);
      if (format === 'zip') zip.file(path, bytes);
      else inline[path] = 'data:' + mime + ';base64,' + bytes.toString('base64');
    }
  }
  media.assign(urls);
  const json = manifest(story);
  const html = renderInteractivePlayerHtml(json, inline);
  zip.file('index.html', html);
  zip.file('story.json', json);
  const buffer = format === 'zip' ? await zip.generateAsync({ type: 'nodebuffer' }) : Buffer.from(html);
  return { buffer, assets: media.blobs.length, references: media.references };
}
