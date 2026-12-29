import { outputDuration } from '../../utils/takeSpecs.ts';
import type {
  AssetItem,
  AssetRef,
  CanvasNode,
  NodeStatus,
  StoryEntity,
} from '../../../../../../packages/opentv-shared/types.ts';

export type MediaItemKind = 'audio' | 'image' | 'video';
export type ImageCategoryFilter = 'all' | 'character' | 'scene' | 'item' | 'other';
export type VideoCategoryFilter = 'all' | 'clip' | 'final';
export type MediaSortMode = 'order' | 'newest' | 'name';

export interface MediaBrowserItem {
  id: string;
  kind: MediaItemKind;
  source: 'node' | 'asset';
  title: string;
  node?: CanvasNode;
  asset?: AssetRef;
  imageCategory?: Exclude<ImageCategoryFilter, 'all'>;
  videoCategory?: Exclude<VideoCategoryFilter, 'all'>;
  audioRole?: 'voiceover' | 'bgm' | 'sfx' | 'audio';
  durationSec?: number;
  width?: number;
  height?: number;
  status?: NodeStatus;
  prompt?: string;
  createdAt?: string;
  orderIndex: number;
}

function inferImageCategory(
  asset: AssetRef | undefined,
  node: CanvasNode | undefined,
  entities: StoryEntity[],
): Exclude<ImageCategoryFilter, 'all'> {
  const cat = asset?.category;
  const role = asset?.role;
  if (cat === 'character' || role === 'character') return 'character';
  if (cat === 'scene' || role === 'scene') return 'scene';
  if (cat === 'item') return 'item';

  const matchedEntity = entities.find(
    (e) =>
      (node && e.refNodeId === node.id) ||
      (asset?.relativePath && e.refAssetPath === asset.relativePath),
  );
  if (matchedEntity) {
    if (matchedEntity.kind === 'character') return 'character';
    if (matchedEntity.kind === 'scene') return 'scene';
    if (matchedEntity.kind === 'prop') return 'item';
  }
  return 'other';
}

function inferVideoCategory(
  asset: AssetRef | undefined,
  node: CanvasNode | undefined,
): Exclude<VideoCategoryFilter, 'all'> {
  if (node?.type === 'editor' || asset?.category === 'final' || asset?.role === 'final') {
    return 'final';
  }
  return 'clip';
}

function inferAudioRole(
  asset: AssetRef | undefined,
  node: CanvasNode | undefined,
): 'voiceover' | 'bgm' | 'sfx' | 'audio' {
  const trackKind = node?.data.audioTrackKind;
  if (trackKind === 'bgm' || trackKind === 'sfx' || trackKind === 'voiceover') {
    return trackKind;
  }
  if (node?.data.mode === 'text-to-music') return 'bgm';
  if (node?.data.mode === 'text-to-sfx') return 'sfx';
  if (node?.data.mode === 'text-to-speech') return 'voiceover';
  if (asset?.role === 'bgm' || asset?.role === 'sfx' || asset?.role === 'voiceover') {
    return asset.role;
  }
  return 'audio';
}

export function buildMediaBrowserItems(params: {
  nodes: CanvasNode[];
  assets: AssetItem[];
  entities?: StoryEntity[];
}): MediaBrowserItem[] {
  const { nodes, assets, entities = [] } = params;
  const items: MediaBrowserItem[] = [];
  const ownedAssetPaths = new Set<string>();
  let orderIndex = 0;

  for (const node of nodes) {
    const output = node.data.outputAssets?.[0];
    if (node.type === 'audio' || node.type === 'image' || node.type === 'video') {
      if (output?.relativePath) {
        ownedAssetPaths.add(output.relativePath);
      }

      const kind: MediaItemKind = node.type;
      const title = (node.data.label || output?.name || node.id).trim();
      const prompt = (node.data.dialogueText || node.data.prompt || '').trim() || undefined;
      const durationSec = kind === 'video' && output
        ? outputDuration(node.data)
        : output?.durationSec ?? node.data.durationSec;

      items.push({
        id: `node:${node.id}`,
        kind,
        source: 'node',
        title,
        node,
        asset: output,
        ...(kind === 'image'
          ? { imageCategory: inferImageCategory(output, node, entities) }
          : {}),
        ...(kind === 'video'
          ? { videoCategory: inferVideoCategory(output, node) }
          : {}),
        ...(kind === 'audio'
          ? { audioRole: inferAudioRole(output, node) }
          : {}),
        durationSec,
        width: output?.width,
        height: output?.height,
        status: node.data.status,
        prompt,
        createdAt: output?.createdAt,
        orderIndex: orderIndex++,
      });
    } else if (node.type === 'editor' && output && output.kind === 'video') {
      if (output.relativePath) {
        ownedAssetPaths.add(output.relativePath);
      }
      const title = (node.data.label || output.name || node.id).trim();
      items.push({
        id: `node:${node.id}`,
        kind: 'video',
        source: 'node',
        title,
        node,
        asset: output,
        videoCategory: 'final',
        durationSec: output.durationSec ?? node.data.durationSec,
        width: output.width,
        height: output.height,
        status: node.data.status,
        prompt: node.data.prompt?.trim() || undefined,
        createdAt: output.createdAt,
        orderIndex: orderIndex++,
      });
    }
  }

  for (const asset of assets) {
    if (asset.kind !== 'audio' && asset.kind !== 'image' && asset.kind !== 'video') {
      continue;
    }
    if (asset.relativePath && ownedAssetPaths.has(asset.relativePath)) {
      continue;
    }
    if (asset.relativePath) {
      ownedAssetPaths.add(asset.relativePath);
    }

    items.push({
      id: `asset:${asset.relativePath || asset.id}`,
      kind: asset.kind,
      source: 'asset',
      title: asset.name || asset.relativePath || asset.id,
      asset,
      ...(asset.kind === 'image'
        ? { imageCategory: inferImageCategory(asset, undefined, entities) }
        : {}),
      ...(asset.kind === 'video'
        ? { videoCategory: inferVideoCategory(asset, undefined) }
        : {}),
      ...(asset.kind === 'audio'
        ? { audioRole: inferAudioRole(asset, undefined) }
        : {}),
      durationSec: asset.durationSec,
      width: asset.width,
      height: asset.height,
      prompt: asset.prompt?.trim() || undefined,
      createdAt: asset.createdAt,
      orderIndex: orderIndex++,
    });
  }

  return items;
}

export function filterAndSortMediaItems(
  items: MediaBrowserItem[],
  opts: {
    query: string;
    sortBy: MediaSortMode;
    imageFilter: ImageCategoryFilter;
    videoFilter: VideoCategoryFilter;
  },
): {
  audio: MediaBrowserItem[];
  images: MediaBrowserItem[];
  videos: MediaBrowserItem[];
  totalAudio: number;
  totalImages: number;
  totalVideos: number;
} {
  const q = opts.query.trim().toLowerCase();

  const matchesQuery = (item: MediaBrowserItem) => {
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      (item.prompt ?? '').toLowerCase().includes(q) ||
      (item.asset?.name ?? '').toLowerCase().includes(q) ||
      (item.asset?.relativePath ?? '').toLowerCase().includes(q)
    );
  };

  const sortItems = (list: MediaBrowserItem[]) => {
    if (opts.sortBy === 'order') {
      return [...list].sort((a, b) => a.orderIndex - b.orderIndex);
    }
    if (opts.sortBy === 'name') {
      return [...list].sort((a, b) => a.title.localeCompare(b.title));
    }
    return [...list].sort((a, b) => {
      const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
      const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
      const na = Number.isFinite(ta) ? ta : 0;
      const nb = Number.isFinite(tb) ? tb : 0;
      if (nb !== na) return nb - na;
      return a.orderIndex - b.orderIndex;
    });
  };

  const allAudio = items.filter((i) => i.kind === 'audio');
  const allImages = items.filter((i) => i.kind === 'image');
  const allVideos = items.filter((i) => i.kind === 'video');

  const audio = sortItems(allAudio.filter(matchesQuery));
  const images = sortItems(
    allImages.filter((item) => {
      if (!matchesQuery(item)) return false;
      if (opts.imageFilter !== 'all' && item.imageCategory !== opts.imageFilter) return false;
      return true;
    }),
  );
  const videos = sortItems(
    allVideos.filter((item) => {
      if (!matchesQuery(item)) return false;
      if (opts.videoFilter !== 'all' && item.videoCategory !== opts.videoFilter) return false;
      return true;
    }),
  );

  return {
    audio,
    images,
    videos,
    totalAudio: allAudio.length,
    totalImages: allImages.length,
    totalVideos: allVideos.length,
  };
}

export function formatAudioClock(sec?: number): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return '--:--';
  const total = Math.round(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function formatVideoDuration(sec?: number, isZh = true): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return '';
  if (sec >= 60) {
    const mins = Math.floor(sec / 60);
    const secs = Math.round(sec % 60);
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  }
  const rounded = Math.round(sec * 10) / 10;
  const display = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return isZh ? `${display}秒` : `${display}s`;
}
