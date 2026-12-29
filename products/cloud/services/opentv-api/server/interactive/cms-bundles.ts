import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Entry, ZipFile } from 'yauzl';
import { isSafeRelativeAssetPath } from '../../../../packages/opentv-shared/asset-urls.ts';
import {
  INTERACTIVE_SCHEMA_VERSION,
  type InteractiveStoryDocument,
  type StoryAspectRatio,
  type StoryMediaSnapshot,
} from '../../../../packages/opentv-shared/interactive-types.ts';
import { archiveEntries, extractFile, readDocument, withArchive } from '../projects/archive-reader.ts';
import { sanitizeFilename, type ProjectStore } from '../projects/store.ts';
import { storySchema } from './service.ts';

const INTERACTIVE_BUNDLE_ENTRY_PATTERN = /^interactive\/([a-zA-Z0-9_-]{3,80})\.json$/;
const MAX_BUNDLE_ENTRIES = 2_000;
const MAX_BUNDLE_EXPANDED_BYTES = 256 * 1024 * 1024;
const MAX_STORY_JSON_BYTES = 4 * 1024 * 1024;

export interface InstantiateInteractiveBundleOptions {
  templateId: string;
  storyId: string;
  titleOverride?: string;
  aspectRatioOverride?: StoryAspectRatio;
  sourceCanvasId?: string;
  signal?: AbortSignal;
}

function fail(status: 400 | 422, message: string): never {
  throw Object.assign(new Error(message), { status });
}

function collectReferencedAssetPaths(story: InteractiveStoryDocument): Set<string> {
  const paths = new Set<string>();
  const add = (rel?: string) => {
    if (!rel) return;
    if (!isSafeRelativeAssetPath(rel) || !rel.startsWith('assets/')) {
      fail(422, `Unsafe asset path in interactive template bundle: ${rel}`);
    }
    paths.add(rel);
  };
  add(story.coverAssetPath);
  for (const member of story.cast ?? []) {
    add(member.referenceAssetPath);
  }
  const addMedia = (media?: StoryMediaSnapshot) => {
    if (!media) return;
    add(media.assetPath);
    add(media.posterPath);
    add(media.audioPath);
  };
  for (const node of story.nodes) {
    addMedia(node.media);
    addMedia(node.media.previousMedia);
  }
  return paths;
}

const VALID_DATA_IMAGE_URL = /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml)(?:;charset=[a-z0-9-]+)?(?:;base64)?,/i;

function sanitizeBundleMediaUrl(rel: string | undefined, url: string | undefined): string | undefined {
  if (rel) return undefined;
  if (!url) return undefined;
  // Self-contained interactive template bundles must never inject external HTTP(S) URLs.
  if (VALID_DATA_IMAGE_URL.test(url)) return url;
  return undefined;
}

function rewriteStoryAssetPaths(
  story: InteractiveStoryDocument,
  remapped: Map<string, string>,
): InteractiveStoryDocument {
  const mapPath = (rel?: string) => (rel ? (remapped.get(rel) ?? rel) : undefined);
  const remapMedia = <T extends StoryMediaSnapshot>(media: T): T => {
    const assetPath = mapPath(media.assetPath);
    const posterPath = mapPath(media.posterPath);
    const audioPath = mapPath(media.audioPath);
    return {
      ...media,
      assetPath,
      url: sanitizeBundleMediaUrl(assetPath, media.url),
      posterPath,
      posterUrl: sanitizeBundleMediaUrl(posterPath, media.posterUrl),
      audioPath,
      audioUrl: sanitizeBundleMediaUrl(audioPath, media.audioUrl),
    };
  };

  const coverAssetPath = mapPath(story.coverAssetPath);
  return {
    ...story,
    coverAssetPath,
    coverUrl: sanitizeBundleMediaUrl(coverAssetPath, story.coverUrl),
    cast: story.cast?.map((member) => {
      const referenceAssetPath = mapPath(member.referenceAssetPath);
      return {
        ...member,
        referenceAssetPath,
        referenceUrl: sanitizeBundleMediaUrl(referenceAssetPath, member.referenceUrl),
      };
    }),
    nodes: story.nodes.map((node) => ({
      ...node,
      media: {
        ...remapMedia(node.media),
        ...(node.media.previousMedia ? { previousMedia: remapMedia(node.media.previousMedia) } : {}),
      },
    })),
  };
}

function pickPrimaryStoryEntry(fileMap: Map<string, Entry>): { name: string; entry: Entry } {
  const candidates: Array<{ name: string; entry: Entry }> = [];
  for (const [name, entry] of fileMap.entries()) {
    if (INTERACTIVE_BUNDLE_ENTRY_PATTERN.test(name)) {
      candidates.push({ name, entry });
    }
  }
  if (!candidates.length) {
    fail(422, 'Interactive template bundle does not contain an interactive story manifest.');
  }
  candidates.sort((left, right) => {
    if (left.name === 'interactive/story.json') return -1;
    if (right.name === 'interactive/story.json') return 1;
    return left.name.localeCompare(right.name);
  });
  return candidates[0];
}

export interface InstantiatedInteractiveBundle {
  story: InteractiveStoryDocument;
  cleanup: () => Promise<void>;
}

async function unpackBundle(
  store: ProjectStore,
  projectId: string,
  zip: ZipFile,
  opts: InstantiateInteractiveBundleOptions,
): Promise<InstantiatedInteractiveBundle> {
  const fileMap = await archiveEntries(zip);
  if (fileMap.size > MAX_BUNDLE_ENTRIES) {
    fail(422, 'Interactive template bundle exceeds maximum entry limit.');
  }
  let expandedBytes = 0;
  for (const entry of fileMap.values()) {
    expandedBytes += entry.uncompressedSize;
    if (expandedBytes > MAX_BUNDLE_EXPANDED_BYTES) {
      fail(422, 'Interactive template bundle exceeds maximum uncompressed size.');
    }
  }

  const primary = pickPrimaryStoryEntry(fileMap);
  if (primary.entry.uncompressedSize > MAX_STORY_JSON_BYTES) {
    fail(422, 'Interactive story manifest in template bundle is too large.');
  }

  const rawBuf = await readDocument(zip, primary.entry);
  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(rawBuf.toString('utf8'));
  } catch {
    fail(422, 'Interactive story manifest in template bundle is not valid JSON.');
  }
  const parsedStory = storySchema.parse(parsedRaw);
  const referenced = collectReferencedAssetPaths(parsedStory);

  const safeSlug = sanitizeFilename(opts.templateId)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'template';
  const namespaceRel = `assets/interactive-templates/${safeSlug}-${randomUUID().slice(0, 8)}`;
  const namespaceAbs = await store.resolveAssetAbsolutePath(projectId, namespaceRel);

  const remapped = new Map<string, string>();
  const extractionPlan: Array<{ entry: Entry; targetRel: string; targetAbs: string }> = [];

  for (const sourceRel of referenced) {
    const entry = fileMap.get(sourceRel);
    if (!entry) {
      fail(422, `Interactive template bundle is missing referenced media: ${sourceRel}`);
    }
    const stripped = sourceRel.slice('assets/'.length);
    const targetRel = `${namespaceRel}/${stripped}`;
    if (!isSafeRelativeAssetPath(targetRel)) {
      fail(422, `Unsafe asset path in interactive template bundle: ${sourceRel}`);
    }
    const targetAbs = await store.resolveAssetAbsolutePath(projectId, targetRel);
    remapped.set(sourceRel, targetRel);
    extractionPlan.push({ entry, targetRel, targetAbs });
  }

  const cleanup = async () => {
    if (extractionPlan.length === 0) return;
    await rm(namespaceAbs, { recursive: true, force: true }).catch(() => {
      // fail-open: preserve the original error if cleanup fails.
      return undefined;
    });
  };

  if (extractionPlan.length > 0) {
    try {
      for (const item of extractionPlan) {
        opts.signal?.throwIfAborted();
        await mkdir(path.dirname(item.targetAbs), { recursive: true });
        await extractFile(zip, item.entry, item.targetAbs, opts.signal);
      }
    } catch (error) {
      await cleanup();
      throw error;
    }
  }

  const now = new Date().toISOString();
  const rewritten = rewriteStoryAssetPaths(parsedStory, remapped);
  return {
    story: {
      ...rewritten,
      schemaVersion: INTERACTIVE_SCHEMA_VERSION,
      storyVersion: 1,
      id: opts.storyId,
      projectId,
      sourceCanvasId: opts.sourceCanvasId,
      title: opts.titleOverride?.trim() || rewritten.title,
      aspectRatio: opts.aspectRatioOverride ?? rewritten.aspectRatio,
      sourceKind: 'template',
      templateId: opts.templateId,
      revision: undefined,
      createdAt: now,
      updatedAt: now,
    },
    cleanup,
  };
}

export async function instantiateInteractiveTemplateBundle(
  store: ProjectStore,
  projectId: string,
  zipBytes: Buffer,
  opts: InstantiateInteractiveBundleOptions,
): Promise<InstantiatedInteractiveBundle> {
  return withArchive(zipBytes, (zip) => unpackBundle(store, projectId, zip, opts));
}
