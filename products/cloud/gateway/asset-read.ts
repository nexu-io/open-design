import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { execute, pluginRoot } from '../hyperframes.ts';
import { verificationBinaries } from '../scripts/verify-export.ts';
import { selectAssetRead, type AssetReadBatchItem, type AssetReadResult, type AssetReference } from '../shared/asset-library.ts';
import type { AssetLibrary } from './asset-library.ts';
import { probeLibraryMedia } from './asset-probe.ts';

const maxPreviewBytes = 4 * 1024 * 1024, maxReadBytes = 8 * 1024 * 1024;
const defaultMaxEdge = 1024, minMaxEdge = 128, maxBatchItems = 12;

type ReadInput = {
  assetId?: string;
  versionId?: string;
  items?: AssetReference[];
  timestamps?: number[];
  start?: number;
  duration?: number;
  maxEdge?: number;
};

function parseMaxEdge(value: unknown, modality: string): { maxEdge: number; warning?: string } {
  if (value === undefined) return { maxEdge: defaultMaxEdge };
  if (modality === 'audio') {
    return {
      maxEdge: defaultMaxEdge,
      warning: `Ignored maxEdge=${String(value)} on audio asset (image/video-only parameter).`,
    };
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minMaxEdge || value > defaultMaxEdge) {
    throw new Error(`INVALID_ARGUMENT: maxEdge must be an integer between ${minMaxEdge} and ${defaultMaxEdge}`);
  }
  return { maxEdge: value };
}

function previewHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}

async function persistPreviewFile(library: AssetLibrary, filename: string, sourceFile: string): Promise<string> {
  const previewDir = await library.store.safePath('previews', library.root);
  await mkdir(previewDir, { recursive: true, mode: 0o700 });
  const target = await library.store.safePath(`previews/${filename}`, library.root);
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    await copyFile(sourceFile, temp);
    await rename(temp, target);
    return target;
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}

async function compositeVideoContactSheet(frameFiles: string[], outputFile: string, sheetMaxEdge: number): Promise<boolean> {
  if (frameFiles.length < 2) return false;
  const cols = frameFiles.length <= 2 ? frameFiles.length : 2;
  const rows = Math.ceil(frameFiles.length / cols);
  const gridMax = Math.max(cols, rows);
  const pad = 4, margin = 4;
  const cell = Math.max(64, Math.floor((sheetMaxEdge - margin * 2 - pad * (gridMax - 1)) / gridMax));

  const args: string[] = ['-v', 'error', '-nostdin'];
  const filters: string[] = [];
  for (const [i, file] of frameFiles.entries()) {
    args.push('-i', file);
    filters.push(
      `color=c=0x1e1e22:s=${cell}x${cell}:r=1:d=1[bg${i}]`,
      `[${i}:v]format=rgba,scale=w=${cell}:h=${cell}:force_original_aspect_ratio=decrease[fg${i}]`,
      `[bg${i}][fg${i}]overlay=(W-w)/2:(H-h)/2:shortest=1,setpts=PTS-STARTPTS[c${i}]`,
    );
  }
  const inputs = frameFiles.map((_, i) => `[c${i}]`).join('');
  filters.push(`${inputs}concat=n=${frameFiles.length}:v=1:a=0,tile=${cols}x${rows}:padding=${pad}:margin=${margin}:color=0x26262a[out]`);
  args.push('-filter_complex', filters.join(';'), '-map', '[out]', '-frames:v', '1', '-fs', String(maxPreviewBytes), '-y', outputFile);
  const command = await execute(verificationBinaries().ffmpeg, args, pluginRoot, 30_000);
  if (command.code) return false;
  const info = await stat(outputFile).catch(() => null);
  return Boolean(info?.isFile() && info.size > 0 && info.size <= maxPreviewBytes);
}

async function readImageContactSheet(library: AssetLibrary, items: AssetReference[], rawMaxEdge: unknown): Promise<AssetReadResult> {
  if (!Array.isArray(items) || !items.length || items.length > maxBatchItems) {
    throw new Error(`INVALID_ARGUMENT: items must select 1–${maxBatchItems} pinned image versions`);
  }
  const { maxEdge: sheetMaxEdge } = parseMaxEdge(rawMaxEdge, 'image');
  const preparedFiles: string[] = [];
  let directory: string | undefined;
  try {
    const resolved: { assetName: string; assetId: string; versionId: string; file: string; sourceFile: string; width?: number; height?: number; mimeType: string; bytes: number }[] = [];
    for (const ref of items) {
      if (!ref || typeof ref !== 'object' || !ref.assetId || !ref.versionId) {
        throw new Error('INVALID_ARGUMENT: each batch read item requires assetId and versionId');
      }
      const { asset, version, filename } = await library.resolve(ref, true);
      if (asset.modality !== 'image') {
        throw new Error('INVALID_ARGUMENT: batch contact-sheet read supports image assets only');
      }
      const prepared = await library.prepare(filename);
      preparedFiles.push(prepared.file);
      if (prepared.sha256 !== version.sha256 || prepared.bytes !== version.bytes || prepared.media.modality !== 'image') {
        throw new Error('ASSET_CONTENT_CHANGED: bytes no longer match the pinned version');
      }
      resolved.push({
        assetName: asset.name,
        assetId: asset.id,
        versionId: version.id,
        file: prepared.file,
        sourceFile: filename,
        width: version.width ?? prepared.media.width,
        height: version.height ?? prepared.media.height,
        mimeType: version.mimeType,
        bytes: version.bytes,
      });
    }
    directory = await mkdtemp(path.join(path.dirname(preparedFiles[0]), 'read-sheet-'));
    const cols = Math.ceil(Math.sqrt(resolved.length));
    const rows = Math.ceil(resolved.length / cols);
    const gridMax = Math.max(cols, rows);
    const pad = 4, margin = 4;
    // Keep the full composited sheet (including padding and margins) strictly within sheetMaxEdge for all 1..12 item grids.
    const cell = Math.max(1, Math.floor((sheetMaxEdge - margin * 2 - pad * (gridMax - 1)) / gridMax));

    const args: string[] = ['-v', 'error', '-nostdin'];
    const filters: string[] = [];
    for (const [i, entry] of resolved.entries()) {
      args.push('-i', entry.file);
      // Composite onto a neutral mid-gray matte so transparent cutouts vs solid boxes stay distinct in one glance.
      filters.push(
        `color=c=0x8c8c94:s=${cell}x${cell}:r=1:d=1[bg${i}]`,
        `[${i}:v]format=rgba,scale=w=${cell}:h=${cell}:force_original_aspect_ratio=decrease[fg${i}]`,
        `[bg${i}][fg${i}]overlay=(W-w)/2:(H-h)/2:shortest=1,setpts=PTS-STARTPTS[c${i}]`,
      );
    }
    if (resolved.length === 1) {
      filters.push(`[c0]pad=${cell + margin * 2}:${cell + margin * 2}:${margin}:${margin}:color=0x26262a[out]`);
    } else {
      const inputs = resolved.map((_, i) => `[c${i}]`).join('');
      filters.push(`${inputs}concat=n=${resolved.length}:v=1:a=0,tile=${cols}x${rows}:padding=${pad}:margin=${margin}:color=0x26262a[out]`);
    }
    const output = path.join(directory, 'sheet.png');
    args.push('-filter_complex', filters.join(';'), '-map', '[out]', '-frames:v', '1', '-fs', String(maxPreviewBytes), '-y', output);
    const command = await execute(verificationBinaries().ffmpeg, args, pluginRoot, 30_000);
    if (command.code) throw new Error('ASSET_READ_FAILED: contact sheet preview could not be rendered');
    const info = await stat(output).catch(() => null);
    if (!info?.isFile() || !info.size || info.size > maxPreviewBytes) {
      throw new Error('ASSET_READ_LIMIT: contact sheet exceeds the byte limit; pass a smaller maxEdge or fewer items');
    }
    const media = await probeLibraryMedia(output);
    if (media.mimeType !== 'image/png') throw new Error('ASSET_READ_FAILED: unexpected preview format');
    const sheetKey = previewHash({
      items: resolved.map(entry => [entry.assetId, entry.versionId]),
      maxEdge: sheetMaxEdge,
    });
    const previewPath = await persistPreviewFile(library, `sheet-${sheetKey}.png`, output);
    const batchItems: AssetReadBatchItem[] = resolved.map((entry, idx) => ({
      index: idx + 1,
      assetId: entry.assetId,
      versionId: entry.versionId,
      name: entry.assetName,
      modality: 'image',
      ...(entry.width ? { width: entry.width } : {}),
      ...(entry.height ? { height: entry.height } : {}),
      mimeType: entry.mimeType,
      bytes: entry.bytes,
      filePath: entry.sourceFile,
    }));
    const legend = batchItems.map(item => `[${item.index}] ${item.name} (${item.assetId}/${item.versionId}${item.width && item.height ? `, ${item.width}x${item.height}` : ''})`).join(' | ');
    return {
      modality: 'image',
      previewPath,
      items: batchItems,
      grid: { cols, rows, cellSize: cell },
      previews: [{ mimeType: media.mimeType, bytes: info.size, width: media.width, height: media.height, previewPath }],
      content: [
        { type: 'text', text: `Contact sheet (${cols}x${rows}, row-major, ${batchItems.length} images, neutral gray matte shows transparent alpha): ${legend}` },
        { type: 'image', mimeType: media.mimeType, data: (await readFile(output)).toString('base64') },
      ],
    };
  } finally {
    await Promise.all(preparedFiles.map(file => rm(file, { force: true }).catch(() => {})));
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

export async function readLibraryAsset(library: AssetLibrary, input: ReadInput): Promise<AssetReadResult> {
  if (input.items !== undefined) {
    if (input.assetId || input.versionId || input.timestamps !== undefined || input.start !== undefined || input.duration !== undefined) {
      throw new Error('INVALID_ARGUMENT: batch read items cannot be combined with assetId, versionId, timestamps, start or duration');
    }
    return readImageContactSheet(library, input.items, input.maxEdge);
  }
  if (!input.assetId || !input.versionId) throw new Error('INVALID_ARGUMENT: read requires assetId and versionId (or image items)');
  const { asset, version, filename } = await library.resolve({ assetId: input.assetId, versionId: input.versionId }, true);
  const warnings: string[] = [];

  const selection = selectAssetRead(asset.modality, version.duration, input);
  if (selection.warning) warnings.push(selection.warning);
  if (asset.modality === '3d') {
    const prepared = await library.prepare(filename);
    try {
      if (prepared.sha256 !== version.sha256 || prepared.bytes !== version.bytes || prepared.media.modality !== '3d') {
        throw new Error('ASSET_CONTENT_CHANGED: bytes no longer match the pinned version');
      }
      const glb = (prepared.media.result?.glb ?? version.result?.glb) as Record<string, unknown> | undefined;
      return {
        assetId: asset.id,
        versionId: version.id,
        modality: '3d',
        version,
        filePath: filename,
        previews: [],
        content: [{
          type: 'text',
          text: `${asset.id}/${version.id}: 3D GLB model (${version.bytes} bytes)\n${JSON.stringify(glb ?? {}, null, 2)}`,
        }],
      };
    } finally {
      await rm(prepared.file, { force: true });
    }
  }
  const parsedMaxEdge = parseMaxEdge(input.maxEdge, asset.modality);
  const maxEdge = parsedMaxEdge.maxEdge;
  if (parsedMaxEdge.warning) warnings.push(parsedMaxEdge.warning);
  const start = selection.start ?? 0, duration = selection.duration ?? 10;
  // Snapshot once so hashing and every preview decode use the same bytes even during external writes.
  const prepared = await library.prepare(filename);
  let directory: string | undefined;
  try {
    if (prepared.sha256 !== version.sha256 || prepared.bytes !== version.bytes || prepared.media.modality !== asset.modality) throw new Error('ASSET_CONTENT_CHANGED: bytes no longer match the pinned version');
    directory = await mkdtemp(path.join(path.dirname(prepared.file), 'read-'));
    const times = asset.modality === 'video' ? selection.timestamps ?? [0] : [0];
    const result: AssetReadResult = {
      assetId: asset.id,
      versionId: version.id,
      modality: asset.modality,
      version,
      filePath: filename,
      ...(warnings.length ? { warnings } : {}),
      previews: [],
      content: [],
    };
    let total = 0;
    const frameFiles: string[] = [];
    for (const [index, timestamp] of times.entries()) {
      const audio = asset.modality === 'audio', output = path.join(directory, `${index}.${audio ? 'wav' : 'png'}`);
      const command = await execute(verificationBinaries().ffmpeg, ['-v', 'error', '-nostdin', '-ss', String(audio ? start : timestamp), '-i', prepared.file,
        ...(audio ? ['-map', '0:a:0', '-t', String(duration), '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le']
          : ['-map', '0:V:0', '-frames:v', '1', '-vf', `scale=w='min(${maxEdge},iw)':h='min(${maxEdge},ih)':force_original_aspect_ratio=decrease`]),
        '-fs', String(maxPreviewBytes), '-y', output], pluginRoot, 30_000);
      if (command.code) throw new Error('ASSET_READ_FAILED: media preview could not be decoded');
      const info = await stat(output).catch(() => null);
      if (!info?.isFile() || !info.size || info.size > maxPreviewBytes || (total += info.size) > maxReadBytes) throw new Error('ASSET_READ_LIMIT: preview exceeds the byte limit; use fewer video frames or smaller source media');
      const media = await probeLibraryMedia(output);
      if (media.mimeType !== (audio ? 'audio/wav' : 'image/png')) throw new Error('ASSET_READ_FAILED: unexpected preview format');
      const previewFileKey = previewHash({
        assetId: asset.id,
        versionId: version.id,
        modality: asset.modality,
        ...(audio ? { start, duration } : { maxEdge, ...(asset.modality === 'video' ? { timestamp, index } : {}) }),
      });
      const persistedPreviewPath = await persistPreviewFile(
        library,
        `${asset.id}-${version.id}-${previewFileKey}.${audio ? 'wav' : 'png'}`,
        output,
      );
      frameFiles.push(output);
      result.previews.push({
        mimeType: media.mimeType,
        bytes: info.size,
        ...(audio ? { start, duration: media.duration } : { width: media.width, height: media.height }),
        ...(asset.modality === 'video' ? { timestamp } : {}),
        previewPath: persistedPreviewPath,
      });
      const warningSuffix = index === 0 && warnings.length ? ` [Warning: ${warnings.join(' ')}]` : '';
      result.content.push({
        type: 'text',
        text: `${asset.id}/${version.id}: ${audio ? `audio from ${start}s (${media.duration}s); playback/listening depends on host support` : asset.modality === 'video' ? `video frame requested at ${timestamp}s (codec seeking may quantize the frame)` : 'image preview'}${warningSuffix}`,
      }, {
        type: audio ? 'audio' : 'image',
        mimeType: media.mimeType,
        data: (await readFile(output)).toString('base64'),
      });
    }

    if (asset.modality === 'video' && frameFiles.length > 1) {
      const sheetOutput = path.join(directory, 'video-sheet.png');
      const composited = await compositeVideoContactSheet(frameFiles, sheetOutput, maxEdge);
      if (composited) {
        const sheetKey = previewHash({
          assetId: asset.id,
          versionId: version.id,
          timestamps: times,
          maxEdge,
        });
        result.previewPath = await persistPreviewFile(library, `video-sheet-${asset.id}-${sheetKey}.png`, sheetOutput);
      } else {
        result.previewPath = result.previews[0]?.previewPath;
      }
    } else {
      result.previewPath = result.previews[0]?.previewPath;
    }

    return result;
  } finally {
    await rm(prepared.file, { force: true });
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}
