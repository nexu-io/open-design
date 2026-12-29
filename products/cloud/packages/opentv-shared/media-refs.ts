import { endpoints } from './api-environment.ts';
import { hasAnySelectedPreset } from './node-presets.ts';
import type { AssetRef, CanvasDocument, CanvasNode, StoryEntity } from './types.ts';

export type MediaInputKind = 'image' | 'video' | 'audio';

export type MediaInputInvalidReason =
  | 'cross_project'
  | 'missing'
  | 'empty'
  | 'corrupt'
  | 'wrong_kind'
  | 'unreadable';

export interface MediaInputDiagnostic {
  relativePath: string;
  kind: MediaInputKind;
  name?: string;
  reason: MediaInputInvalidReason;
  sizeBytes?: number;
  detail?: string;
}

export type MediaHealthMap = Readonly<Record<string, MediaInputDiagnostic>>;

export interface ConsumedMediaRef {
  sourceProjectId?: string;
  kind: MediaInputKind;
  relativePath: string;
  label: string;
}

export function isLocalRelativeMediaPath(relativePath?: string): boolean {
  const trimmed = relativePath?.trim() ?? '';
  if (!trimmed) return false;
  if (/^(?:https?:|data:|blob:)/i.test(trimmed)) return false;
  if (trimmed.startsWith('__planned_')) return false;
  return true;
}

export function mediaHealthKey(kind: MediaInputKind, relativePath: string): string {
  return `${kind}:${relativePath.trim().replaceAll('\\', '/').replace(/^\/+/, '')}`;
}

export function mediaBaseName(relativePath: string): string {
  const normalized = relativePath.trim().replaceAll('\\', '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

// Community bundles contain placeholders under remote/, not local files. Never
// treat arbitrary external links or assets owned by another project as downloads.
export function isTemplateMedia(ref: AssetRef): ref is AssetRef & { url: string; kind: MediaInputKind } {
  if (ref.sourceProjectId || typeof ref.url !== 'string' || !/^https:\/\//i.test(ref.url)) return false;
  const pattern = ref.kind === 'image' ? /^remote\/[\w.-]+\.(?:webp|png)$/
    : ref.kind === 'audio' ? /^remote\/[\w.-]+\.(?:mp3|wav)$/i
    : ref.kind === 'video' ? /^remote\/[\w.-]+\.mp4$/i : undefined;
  if (!pattern?.test(ref.relativePath)) return false;
  if (!URL.canParse(ref.url)) return false;
  const url = new URL(ref.url);
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  if (ref.kind !== 'image' && (url.origin === endpoints.prism || url.origin === endpoints.releases)) return true;
  return ['libtv-res.liblib.art', 'liblibai-online.liblib.cloud', 'files.tapnow.art',
    'files.tapnow.media', 'app.tapnow.media'].includes(url.hostname) ||
    (url.hostname === 'storage.googleapis.com' && url.pathname.startsWith('/tablabs-453508-data-agent/'));
}

// Leave finished sources in the graph so consumers validate the actual files,
// never a placeholder for future generation. Explicit generation still runs.
export function isWorkflowSource(canvas: Pick<CanvasDocument, 'nodes' | 'edges'>, { id, type, data }: CanvasNode) {
  if (data.status !== 'completed' || data.prompt?.trim() || data.dialogueText?.trim() || data.mode ||
      data.inputAssets?.length || data.takeHistory?.length || hasAnySelectedPreset(data.presets)) return false;
  const kind = type === 'editor' ? 'video' : type;
  const asset = data.outputAssets?.find(ref => ref.kind === kind && ref.relativePath?.trim());
  if (!asset) return false;
  const incoming = new Set(canvas.edges.filter(e => e.target === id).map(e => e.source));
  if (!incoming.size && (type === 'image' || type === 'audio')) return true;
  if (!isTemplateMedia(asset)) return false;
  // Some bundles also include disconnected final cuts and promptless clips.
  if (type === 'editor') return !incoming.size && !data.editorTimeline?.clips?.length;
  return !canvas.nodes.some(n => incoming.has(n.id) &&
    (['text', 'script', 'director'].includes(n.type) || (type === 'video' && ['image', 'stage3d'].includes(n.type))));
}

export function collectCanvasMediaRefs(
  canvas: CanvasDocument | undefined,
  entities?: readonly StoryEntity[],
): ConsumedMediaRef[] {
  if (!canvas) return [];
  const refs: ConsumedMediaRef[] = [];
  const seen = new Set<string>();
  const push = (kind: AssetRef['kind'] | MediaInputKind, relativePath: string | undefined, label?: string) => {
    if (kind !== 'image' && kind !== 'video' && kind !== 'audio') return;
    if (!relativePath || !isLocalRelativeMediaPath(relativePath)) return;
    const dedupeKey = mediaHealthKey(kind, relativePath);
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    refs.push({
      kind,
      relativePath: relativePath.trim(),
      label: label?.trim() || mediaBaseName(relativePath),
    });
  };

  for (const node of canvas.nodes) {
    if (!node?.data) continue;
    for (const ref of node.data.outputAssets ?? []) {
      if (!isTemplateMedia(ref)) push(ref.kind, ref.relativePath, ref.name);
    }
    for (const ref of node.data.inputAssets ?? []) {
      push(ref.kind, ref.relativePath, ref.name);
    }
    for (const cam of node.data.stage3d?.cameras ?? []) {
      if (cam.lastCapturePath) {
        push('image', cam.lastCapturePath, cam.label);
      }
    }
  }

  if (canvas.consistencyLock?.locked) {
    const entitiesById = new Map((entities ?? []).map((e) => [e.id, e]));
    for (const charId of canvas.consistencyLock.characterIds ?? []) {
      const entity = entitiesById.get(charId);
      if (entity?.refAssetPath) {
        push('image', entity.refAssetPath, entity.name);
      }
    }
  }

  return refs;
}
