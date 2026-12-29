import { createReadStream } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type JSZip from 'jszip';
import type { Entry, ZipFile } from 'yauzl';
import { hostedApiPrefix, standaloneApiPrefix } from '../../../../packages/opentv-shared/api-prefix.ts';
import { isSafeRelativeAssetPath } from '../../../../packages/opentv-shared/asset-urls.ts';
import { readDocument } from './archive-reader.ts';
import { type ProjectStore, writeJsonAtomic } from './store.ts';

export const INTERACTIVE_ARCHIVE_FILE = /^interactive\/([a-zA-Z0-9_-]{3,80})\.json$/;
const MAX_ARCHIVE_METADATA_BYTES = 64 * 1024 * 1024;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isLocalApiUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return value.startsWith(`${standaloneApiPrefix}/`) || value.startsWith(`${hostedApiPrefix}/`);
}

export function parseInteractiveArchiveStory(data: Buffer | string): Record<string, unknown> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(typeof data === 'string' ? data : data.toString('utf8'));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    // fail-open: corrupt interactive story JSON is skipped during archive parsing.
    return undefined;
  }
  if (!isPlainRecord(parsed) || !Array.isArray(parsed.nodes) || typeof parsed.startNodeId !== 'string') {
    return undefined;
  }
  return parsed;
}

export function collectInteractiveReferencedPaths(story: Record<string, unknown>, out: Set<string>): void {
  const add = (value: unknown) => {
    if (typeof value === 'string' && isSafeRelativeAssetPath(value) && value.startsWith('assets/')) {
      out.add(value);
    }
  };
  add(story.coverAssetPath);
  if (Array.isArray(story.cast)) {
    for (const member of story.cast) {
      if (isPlainRecord(member)) add(member.referenceAssetPath);
    }
  }
  const addMedia = (media: unknown) => {
    if (!isPlainRecord(media)) return;
    add(media.assetPath);
    add(media.posterPath);
    add(media.audioPath);
  };
  if (Array.isArray(story.nodes)) {
    for (const node of story.nodes) {
      if (!isPlainRecord(node) || !isPlainRecord(node.media)) continue;
      addMedia(node.media);
      addMedia(node.media.previousMedia);
    }
  }
}

export function sanitizeInteractiveArchiveStory(story: Record<string, unknown>, projectId?: string): Record<string, unknown> {
  const copy = structuredClone(story);
  const stripLocalUrl = (obj: Record<string, unknown>, key: string) => {
    if (isLocalApiUrl(obj[key])) delete obj[key];
  };
  stripLocalUrl(copy, 'coverUrl');
  if (Array.isArray(copy.cast)) {
    for (const member of copy.cast) {
      if (isPlainRecord(member)) stripLocalUrl(member, 'referenceUrl');
    }
  }
  const scrubMedia = (media: unknown) => {
    if (!isPlainRecord(media)) return;
    stripLocalUrl(media, 'url');
    stripLocalUrl(media, 'posterUrl');
    stripLocalUrl(media, 'audioUrl');
  };
  if (Array.isArray(copy.nodes)) {
    for (const node of copy.nodes) {
      if (!isPlainRecord(node) || !isPlainRecord(node.media)) continue;
      scrubMedia(node.media);
      scrubMedia(node.media.previousMedia);
    }
  }
  if (projectId) copy.projectId = projectId;
  return copy;
}

export async function collectInteractiveArchiveRecords(
  projectRoot: string,
  lightweightReferencedPaths?: Set<string>,
  signal?: AbortSignal,
): Promise<Array<{ rel: string; story: Record<string, unknown> }>> {
  const interactiveDir = path.join(projectRoot, 'interactive');
  const info = await lstat(interactiveDir).catch(() => {
    // fail-open: projects without an interactive/ folder simply have no interactive stories to export.
    return null;
  });
  if (!info?.isDirectory()) return [];
  const records: Array<{ rel: string; story: Record<string, unknown> }> = [];
  for (const entry of await readdir(interactiveDir, { withFileTypes: true })) {
    signal?.throwIfAborted();
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    const rel = `interactive/${entry.name}`;
    if (!INTERACTIVE_ARCHIVE_FILE.test(rel)) continue;
    const parsed = parseInteractiveArchiveStory(await readFile(path.join(interactiveDir, entry.name), { signal }));
    if (!parsed) continue;
    const cleaned = sanitizeInteractiveArchiveStory(parsed);
    if (lightweightReferencedPaths) {
      collectInteractiveReferencedPaths(cleaned, lightweightReferencedPaths);
    }
    records.push({ rel, story: cleaned });
  }
  return records;
}

export async function addHiddenInteractivePosterFiles(
  rootFolder: JSZip,
  store: ProjectStore,
  projectId: string,
  records: Array<{ rel: string; story: Record<string, unknown> }>,
  signal?: AbortSignal,
): Promise<void> {
  if (!records.length) return;
  const referenced = new Set<string>();
  for (const record of records) {
    collectInteractiveReferencedPaths(record.story, referenced);
  }
  for (const rel of referenced) {
    signal?.throwIfAborted();
    if (!rel.startsWith('assets/interactive/') || rootFolder.file(rel)) continue;
    if (/^assets\/\.template-media(?:\/|$)/i.test(rel)) continue;
    const base = path.posix.basename(rel);
    if (!base.startsWith('.') || base === '.DS_Store') continue;
    const abs = await store.resolveAssetAbsolutePath(projectId, rel).catch(() => {
      // fail-open: skip unresolvable optional poster reference during archive export.
      return null;
    });
    if (!abs) continue;
    const info = await lstat(abs).catch(() => {
      // fail-open: missing optional poster file is skipped during archive export.
      return null;
    });
    if (!info?.isFile()) continue;
    rootFolder.file(rel, Readable.from((async function* () {
      yield* createReadStream(abs, { signal });
    })(), { objectMode: false }));
  }
}

export async function extractInteractiveArchiveStories(
  zip: ZipFile,
  fileMap: Map<string, Entry>,
  initialMetadataBytes: number,
): Promise<{ stories: Map<string, Record<string, unknown>>; metadataBytes: number }> {
  const stories = new Map<string, Record<string, unknown>>();
  let metadataBytes = initialMetadataBytes;
  for (const [name, entry] of fileMap) {
    if (!INTERACTIVE_ARCHIVE_FILE.test(name)) continue;
    metadataBytes += entry.uncompressedSize;
    if (metadataBytes > MAX_ARCHIVE_METADATA_BYTES) {
      throw new Error('Archive metadata exceeds maximum allowed size');
    }
    const story = parseInteractiveArchiveStory(await readDocument(zip, entry));
    if (story) {
      stories.set(name, story);
    } else {
      fileMap.delete(name);
    }
  }
  return { stories, metadataBytes };
}

export async function writeInteractiveArchiveStory(
  stories: Map<string, Record<string, unknown>>,
  relName: string,
  targetPath: string,
  projectId: string,
): Promise<boolean> {
  const story = stories.get(relName);
  if (!story) return false;
  await writeJsonAtomic(targetPath, sanitizeInteractiveArchiveStory(story, projectId));
  return true;
}
