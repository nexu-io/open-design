import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { InteractiveStoryDocument, ValidationReport } from '../../../../packages/opentv-shared/interactive-types.ts';
import { runCommand } from '../child-processes.ts';
import { resolveMediaBinaries } from '../media/ffmpeg.ts';
import type { ProjectStore } from '../projects/store.ts';
import { portableJson } from './exporter-assets.ts';
import copy from './exporter-copy.json' with { type: 'json' };
import { prepareInteractiveExport, renderInteractivePlayerHtml } from './exporter.ts';

export const MAX_INTERACTIVE_SHARE_BYTES = 50 * 1024 * 1024;
export const MAX_INTERACTIVE_SHARE_FILES = 500;
const VIDEO_OPTIMIZE_MIN_BYTES = 1_500_000;
const IMAGE_OPTIMIZE_MIN_BYTES = 300_000;
const FFMPEG_TIMEOUT_MS = 120_000;

export interface InteractiveShareBundle {
  files: Map<string, Buffer>;
  entryPath: 'index.html';
  fileCount: number;
  totalBytes: number;
  contentFingerprint: string;
  storyRevision: string;
  optimizedVideos: number;
  validation: ValidationReport;
  title: string;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sanitizeMetaText(value: string | undefined | null, maxLength = 200): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim();
}

function safeHttpsUrl(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^https:\/\//i.test(trimmed) || /[\r\n\u0000-\u001f"'<>]/.test(trimmed)) return null;
  const parsed = URL.parse(trimmed);
  if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  return parsed.href;
}

export function computeStoryRevision(story: InteractiveStoryDocument): string {
  const payload = {
    id: story.id,
    title: story.title,
    description: story.description ?? '',
    aspectRatio: story.aspectRatio,
    startNodeId: story.startNodeId,
    storyVersion: story.storyVersion,
    updatedAt: story.updatedAt,
    coverAssetPath: story.coverAssetPath ?? '',
    coverUrl: story.coverUrl ?? '',
    variables: story.variables,
    nodes: story.nodes.map(node => ({
      id: node.id,
      code: node.code,
      title: node.title,
      summary: node.summary ?? '',
      dialogue: node.dialogue ?? '',
      media: {
        kind: node.media.kind,
        assetPath: node.media.assetPath ?? '',
        url: node.media.url ?? '',
        posterPath: node.media.posterPath ?? '',
        posterUrl: node.media.posterUrl ?? '',
        audioPath: node.media.audioPath ?? '',
        audioUrl: node.media.audioUrl ?? '',
        durationMs: node.media.durationMs,
        trimStartMs: node.media.trimStartMs ?? 0,
      },
      nextNodeId: node.nextNodeId ?? '',
      choiceTrigger: node.choiceTrigger ?? null,
      choices: node.choices,
      branchInteraction: node.branchInteraction ?? null,
      events: node.events,
      subtitles: node.subtitles ?? [],
      ending: node.ending ?? null,
    })),
  };
  return createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex');
}

/**
 * Runtime loader injected into published cloud shares.
 * Fetches relative ./assets/* video & audio clips into typed Blob URLs so playback works cleanly
 * even when the cloud static host serves .mp4/.m4a as application/octet-stream without HTTP Range,
 * preloads Scene 01 while on the cover screen, and prefetches prioritized upcoming branches with
 * bounded concurrency only after the active scene is ready.
 */
const SHARE_MEDIA_RUNTIME_SCRIPT = `
  const SHARE_MIMES = {
    mp4:'video/mp4', m4v:'video/mp4', webm:'video/webm', mov:'video/quicktime', mkv:'video/x-matroska', avi:'video/x-msvideo',
    mp3:'audio/mpeg', m4a:'audio/mp4', aac:'audio/aac', wav:'audio/wav', ogg:'audio/ogg', opus:'audio/opus', flac:'audio/flac',
  };
  const blobCache = new Map();
  const blobUrls = new Map();
  const posterWarm = new Set();
  const prefetchQueue = [];
  const prefetchQueued = new Set();
  const MAX_BLOBS = 24;
  const MAX_PREFETCH_CONCURRENCY = 2;
  let activePrefetches = 0;
  let unloading = false;
  function mimeForAsset(src) {
    const clean = src.split('?')[0].split('#')[0];
    const ext = (clean.split('.').pop() || '').toLowerCase();
    return SHARE_MIMES[ext] || 'application/octet-stream';
  }
  function touchBlob(src) {
    const existing = blobUrls.get(src);
    if (!existing) return;
    blobUrls.delete(src);
    blobUrls.set(src, existing);
  }
  function evictBlobs() {
    while (blobUrls.size > MAX_BLOBS) {
      const oldestKey = blobUrls.keys().next().value;
      if (!oldestKey) break;
      const oldestUrl = blobUrls.get(oldestKey);
      if (oldestUrl === video.src || oldestUrl === audio.src) {
        blobUrls.delete(oldestKey);
        blobUrls.set(oldestKey, oldestUrl);
        if (blobUrls.size <= 2) break;
        continue;
      }
      blobUrls.delete(oldestKey);
      blobCache.delete(oldestKey);
      try { URL.revokeObjectURL(oldestUrl); } catch {}
    }
  }
  function warmPoster(url) {
    if (!url || posterWarm.has(url) || location.protocol === 'file:') return;
    posterWarm.add(url);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
  }
  resolveTrackSync = src => {
    if (!src || !src.startsWith('./assets/') || location.protocol === 'file:') return null;
    const ready = blobUrls.get(src);
    if (!ready) return null;
    touchBlob(src);
    return ready;
  };
  loadTrackSrc = src => {
    if (!src || !src.startsWith('./assets/') || location.protocol === 'file:') return Promise.resolve(src);
    const cached = blobCache.get(src);
    if (cached) {
      touchBlob(src);
      return cached;
    }
    const pending = fetch(src)
      .then(res => { if (!res.ok) throw new Error('HTTP ' + res.status); return res.arrayBuffer(); })
      .then(buf => {
        const objectUrl = URL.createObjectURL(new Blob([buf], { type: mimeForAsset(src) }));
        if (unloading) {
          try { URL.revokeObjectURL(objectUrl); } catch {}
          return src;
        }
        blobUrls.set(src, objectUrl);
        evictBlobs();
        return objectUrl;
      })
      .catch(() => {
        blobCache.delete(src);
        return src;
      });
    blobCache.set(src, pending);
    return pending;
  };
  function pumpPrefetch() {
    while (!unloading && activePrefetches < MAX_PREFETCH_CONCURRENCY && prefetchQueue.length) {
      const src = prefetchQueue.shift();
      prefetchQueued.delete(src);
      if (!src || blobCache.has(src)) continue;
      activePrefetches++;
      void loadTrackSrc(src).finally(() => {
        activePrefetches--;
        pumpPrefetch();
      });
    }
  }
  function enqueuePrefetch(src) {
    if (!src || !src.startsWith('./assets/') || location.protocol === 'file:') return;
    if (blobCache.has(src) || prefetchQueued.has(src)) return;
    prefetchQueued.add(src);
    prefetchQueue.push(src);
    pumpPrefetch();
  }
  function enqueueNodeMedia(target) {
    if (!target?.media) return false;
    let added = false;
    if (target.media.posterUrl) warmPoster(target.media.posterUrl);
    if (target.media.kind === 'video' && target.media.url?.startsWith('./assets/')) {
      enqueuePrefetch(target.media.url);
      added = true;
    }
    if (target.media.audioUrl?.startsWith('./assets/')) {
      enqueuePrefetch(target.media.audioUrl);
      added = true;
    }
    return added;
  }
  preloadStartScene = (node, onReady) => {
    if (!node || location.protocol === 'file:') { if (onReady) onReady(); return; }
    if (node.media?.posterUrl) warmPoster(node.media.posterUrl);
    const jobs = [];
    if (node.media?.kind === 'video' && node.media.url?.startsWith('./assets/')) jobs.push(loadTrackSrc(node.media.url));
    if (node.media?.audioUrl?.startsWith('./assets/')) jobs.push(loadTrackSrc(node.media.audioUrl));
    if (!jobs.length) { if (onReady) onReady(); return; }
    void Promise.all(jobs).then(() => { if (!unloading && onReady) onReady(); });
  };
  prefetchScene = (node, vars) => {
    if (!node || location.protocol === 'file:') return;
    prefetchQueue.length = 0;
    prefetchQueued.clear();
    const prioritized = [];
    const seen = new Set();
    const pushId = id => { if (id && id !== node.id && !seen.has(id)) { seen.add(id); prioritized.push(id); } };
    if (node.nextNodeId) pushId(node.nextNodeId);
    const visible = engine.choices(node, vars || state.variables);
    for (const item of visible) if (item.enabled && item.choice.targetNodeId) pushId(item.choice.targetNodeId);
    for (const ev of node.events || []) {
      if (ev.hotspot?.targetNodeId) pushId(ev.hotspot.targetNodeId);
      if (ev.qte?.successTargetNodeId) pushId(ev.qte.successTargetNodeId);
      if (ev.qte?.failTargetNodeId) pushId(ev.qte.failTargetNodeId);
      for (const b of ev.branches || []) if (b.targetNodeId) pushId(b.targetNodeId);
    }
    for (const item of visible) if (!item.enabled && item.choice.targetNodeId) pushId(item.choice.targetNodeId);
    let queued = 0;
    for (const targetId of prioritized) {
      if (queued >= 4) break;
      const target = story.nodes.find(item => item.id === targetId);
      if (!target) continue;
      if (enqueueNodeMedia(target)) queued++;
    }
    // 2-hop lookahead for linear scenes so sequential cuts feel instantaneous too.
    if (prioritized.length === 1 && queued < 4) {
      const nextNode = story.nodes.find(item => item.id === prioritized[0]);
      if (nextNode?.nextNodeId && !seen.has(nextNode.nextNodeId)) {
        const hop2 = story.nodes.find(item => item.id === nextNode.nextNodeId);
        if (hop2) enqueueNodeMedia(hop2);
      }
    }
  };
  addEventListener('pagehide', event => {
    if (event.persisted) return;
    unloading = true;
    prefetchQueue.length = 0;
    prefetchQueued.clear();
    for (const url of blobUrls.values()) { try { URL.revokeObjectURL(url); } catch {} }
    blobUrls.clear();
    blobCache.clear();
  });
`;

async function optimizeShareMediaBytes(
  ffmpeg: string | null,
  input: { mime: string; bytes: Buffer },
): Promise<{ mime: string; bytes: Buffer; optimizedVideo: boolean }> {
  if (!ffmpeg) return { ...input, optimizedVideo: false };
  const isVideo = input.mime.startsWith('video/') && input.bytes.length >= VIDEO_OPTIMIZE_MIN_BYTES;
  const isRaster = (input.mime === 'image/png' || input.mime === 'image/jpeg') && input.bytes.length >= IMAGE_OPTIMIZE_MIN_BYTES;
  if (!isVideo && !isRaster) return { ...input, optimizedVideo: false };

  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'opentv-ig-share-opt-'));
  try {
    const ext = isVideo ? 'mp4' : input.mime === 'image/png' ? 'png' : 'jpg';
    const inFile = path.join(tempDir, `in.${ext}`);
    const outFile = path.join(tempDir, isVideo ? 'out.mp4' : 'out.webp');
    await writeFile(inFile, input.bytes);
    const args = isVideo
      ? [
          '-nostats', '-loglevel', 'error', '-y', '-i', inFile,
          '-vf', "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
          '-c:v', 'libx264', '-preset', 'medium', '-crf', '25', '-pix_fmt', 'yuv420p',
          '-movflags', '+faststart', '-c:a', 'aac', '-b:a', '96k', outFile,
        ]
      : ['-nostats', '-loglevel', 'error', '-y', '-i', inFile, '-c:v', 'libwebp', '-quality', '82', outFile];
    await runCommand(ffmpeg, args, { timeout: FFMPEG_TIMEOUT_MS, windowsHide: true });
    const outBytes = await readFile(outFile);
    if (outBytes.length > 0 && outBytes.length < input.bytes.length) {
      return {
        mime: isVideo ? 'video/mp4' : 'image/webp',
        bytes: outBytes,
        optimizedVideo: isVideo,
      };
    }
    return { ...input, optimizedVideo: false };
  } catch {
    // fail-open: keep original verified asset bytes when FFmpeg transcoding is unavailable or fails.
    return { ...input, optimizedVideo: false };
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

function buildShareMetaHtml(title: string, description: string, coverUrl?: string) {
  const fullTitle = `${title} · OpenDesign TV`;
  const safeTitle = escapeHtmlAttr(fullTitle);
  const safeDesc = escapeHtmlAttr(description);
  const ogImage = safeHttpsUrl(coverUrl);
  const tags = [
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="OpenDesign TV">',
    `<meta property="og:title" content="${safeTitle}">`,
    `<meta property="og:description" content="${safeDesc}">`,
    `<meta name="description" content="${safeDesc}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${safeTitle}">`,
    `<meta name="twitter:description" content="${safeDesc}">`,
    ...(ogImage
      ? [
          `<meta property="og:image" content="${escapeHtmlAttr(ogImage)}">`,
          `<meta name="twitter:image" content="${escapeHtmlAttr(ogImage)}">`,
        ]
      : []),
  ];
  return { titleHtml: safeTitle, headMetaHtml: `${tags.join('\n')}\n` };
}

export async function buildInteractiveShareBundle(
  store: ProjectStore,
  story: InteractiveStoryDocument,
  opts: { allowPlaceholders?: boolean; title?: string; optimizeMedia?: boolean } = {},
): Promise<InteractiveShareBundle> {
  const shouldOptimize = opts.optimizeMedia !== false;
  const ffmpeg = shouldOptimize
    ? (await resolveMediaBinaries().catch(() => {
        // fail-open: media binaries are optional for share packaging; original bytes remain valid.
        return { ffmpeg: null };
      })).ffmpeg ?? null
    : null;
  let optimizedVideos = 0;

  const prepared = await prepareInteractiveExport(store, story, {
    allowPlaceholders: opts.allowPlaceholders,
    inlineAssets: false,
    optimizeAsset: shouldOptimize
      ? async input => {
          const result = await optimizeShareMediaBytes(ffmpeg, input);
          if (result.optimizedVideo) optimizedVideos++;
          return { mime: result.mime, bytes: result.bytes };
        }
      : undefined,
  });

  const displayTitle = sanitizeMetaText(opts.title || prepared.manifest.title, 120) || copy.player.title;
  const description = sanitizeMetaText(prepared.manifest.description, 220) || copy.player.shareDescription;
  const meta = buildShareMetaHtml(displayTitle, description, prepared.manifest.coverUrl);
  const html = renderInteractivePlayerHtml(prepared.json, {}, prepared.external.size > 0, {
    titleHtml: meta.titleHtml,
    headMetaHtml: meta.headMetaHtml,
    runtimeScript: SHARE_MEDIA_RUNTIME_SCRIPT,
  });

  const files = new Map<string, Buffer>(prepared.files);
  files.set('index.html', Buffer.from(html, 'utf8'));

  let totalBytes = 0;
  const fingerprintHash = createHash('sha256');
  const sortedPaths = [...files.keys()].sort();
  for (const relPath of sortedPaths) {
    const bytes = files.get(relPath)!;
    totalBytes += bytes.length;
    fingerprintHash.update(relPath, 'utf8');
    fingerprintHash.update('\0', 'utf8');
    fingerprintHash.update(createHash('sha256').update(bytes).digest());
    fingerprintHash.update('\n', 'utf8');
  }

  if (files.size > MAX_INTERACTIVE_SHARE_FILES) {
    throw Object.assign(
      new Error(`Interactive share bundle exceeds the ${MAX_INTERACTIVE_SHARE_FILES}-file publish limit (${files.size} files).`),
      { status: 400, code: 'SHARE_BUNDLE_TOO_LARGE' },
    );
  }
  if (totalBytes > MAX_INTERACTIVE_SHARE_BYTES) {
    const mb = (totalBytes / (1024 * 1024)).toFixed(1);
    throw Object.assign(
      new Error(`Interactive share bundle (${mb} MB) exceeds the 50 MB cloud share limit. Shorten or compress large clips before sharing.`),
      { status: 400, code: 'SHARE_BUNDLE_TOO_LARGE' },
    );
  }

  return {
    files,
    entryPath: 'index.html',
    fileCount: files.size,
    totalBytes,
    contentFingerprint: fingerprintHash.digest('hex'),
    storyRevision: computeStoryRevision(story),
    optimizedVideos,
    validation: JSON.parse(portableJson(prepared.validation)),
    title: displayTitle,
  };
}

export async function stageInteractiveShareBundle(targetDir: string, files: Map<string, Buffer>): Promise<void> {
  for (const [relativePath, bytes] of files) {
    const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized || normalized.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new Error(`Invalid bundle file path: ${relativePath}`);
    }
    const destination = path.join(targetDir, normalized);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, bytes);
  }
}
