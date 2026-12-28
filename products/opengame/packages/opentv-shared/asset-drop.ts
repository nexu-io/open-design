import { BRAND } from './brand.ts';
import type {
  AspectRatio,
  AssetKind,
  CanvasNode,
  NodeType,
  ScriptShot,
} from './types.ts';

export interface DroppedAssetClassification {
  nodeType: NodeType;
  assetKind: AssetKind;
  label: string;
  isTextContent?: boolean;
  isStructuredScript?: boolean;
  isLiveGlb?: boolean;
}

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.avif',
  '.svg',
  '.bmp',
]);

const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.webm',
  '.m4v',
  '.mkv',
  '.avi',
]);

const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.wav',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.flac',
]);

const STRUCTURED_SCRIPT_EXTENSIONS = new Set([
  '.srt',
  '.vtt',
  '.fountain',
]);

const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.json',
]);

const MODEL3D_EXTENSIONS = new Set([
  '.glb',
  '.gltf',
  '.obj',
  '.stl',
  '.3mf',
]);

export const SUPPORTED_DROP_EXTENSIONS: readonly string[] = [
  ...IMAGE_EXTENSIONS,
  ...VIDEO_EXTENSIONS,
  ...AUDIO_EXTENSIONS,
  ...STRUCTURED_SCRIPT_EXTENSIONS,
  ...TEXT_EXTENSIONS,
  ...MODEL3D_EXTENSIONS,
];

export const ASSET_UPLOAD_ACCEPT =
  'image/*,video/*,audio/*,.txt,.md,.markdown,.srt,.vtt,.json,.csv,.fountain,.glb,.gltf,.obj,.stl,.3mf';

export const PROJECT_IMPORT_ACCEPT = ['.zip', ...BRAND.legacy.archiveExtensions.map(ext => '.' + ext)].join(',');
export const HOME_IMPORT_ACCEPT = `${ASSET_UPLOAD_ACCEPT},${PROJECT_IMPORT_ACCEPT}`;

function extractExt(filename: string): string {
  const base = filename.trim().split(/[\\/]/).pop() ?? '';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) return '';
  return base.slice(dotIdx).toLowerCase();
}

function extractStem(filename: string): string {
  const base = (filename.trim().split(/[\\/]/).pop() ?? '').trim();
  if (!base) return 'Asset';
  const dotIdx = base.lastIndexOf('.');
  const stem = dotIdx > 0 ? base.slice(0, dotIdx).trim() : base;
  return stem || base;
}

export function classifyDroppedFile(
  filename: string,
  mimeType?: string,
): DroppedAssetClassification | null {
  const ext = extractExt(filename);
  const mime = (mimeType ?? '').trim().toLowerCase().split(';')[0];
  const label = extractStem(filename);

  if (IMAGE_EXTENSIONS.has(ext) || mime.startsWith('image/')) {
    return {
      nodeType: 'image',
      assetKind: 'image',
      label,
    };
  }

  if (VIDEO_EXTENSIONS.has(ext) || mime.startsWith('video/')) {
    return {
      nodeType: 'video',
      assetKind: 'video',
      label,
    };
  }

  if (AUDIO_EXTENSIONS.has(ext) || mime.startsWith('audio/')) {
    return {
      nodeType: 'audio',
      assetKind: 'audio',
      label,
    };
  }

  if (STRUCTURED_SCRIPT_EXTENSIONS.has(ext)) {
    return {
      nodeType: 'script',
      assetKind: 'script',
      label,
      isTextContent: true,
      isStructuredScript: true,
    };
  }

  if (
    TEXT_EXTENSIONS.has(ext) ||
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/x-subrip'
  ) {
    return {
      nodeType: 'text',
      assetKind: 'script',
      label,
      isTextContent: true,
    };
  }

  if (MODEL3D_EXTENSIONS.has(ext) || mime.startsWith('model/')) {
    return {
      nodeType: 'stage3d',
      assetKind: 'model3d',
      label,
      isLiveGlb: ext === '.glb' || ext === '.gltf',
    };
  }

  return null;
}

const ASPECT_RATIO_CANDIDATES: ReadonlyArray<{ ratio: number; value: AspectRatio }> = [
  { ratio: 16 / 9, value: '16:9' },
  { ratio: 4 / 3, value: '4:3' },
  { ratio: 1, value: '1:1' },
  { ratio: 3 / 4, value: '3:4' },
  { ratio: 9 / 16, value: '9:16' },
];

export function inferAspectRatioFromDimensions(
  width?: number,
  height?: number,
): AspectRatio | undefined {
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return undefined;
  }
  const actual = width / height;
  let best = ASPECT_RATIO_CANDIDATES[0];
  let bestDiff = Math.abs(Math.log(actual / best.ratio));
  for (let i = 1; i < ASPECT_RATIO_CANDIDATES.length; i++) {
    const candidate = ASPECT_RATIO_CANDIDATES[i];
    const diff = Math.abs(Math.log(actual / candidate.ratio));
    if (diff < bestDiff) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best.value;
}

export function computeDropPositions(
  origin: { x: number; y: number },
  count: number,
  opts: { columns?: number; colGap?: number; rowGap?: number } = {},
): Array<{ x: number; y: number }> {
  if (count <= 0) return [];
  const baseX = Math.round(origin.x - 140);
  const baseY = Math.round(origin.y - 90);
  if (count === 1) {
    return [{ x: baseX, y: baseY }];
  }
  const columns = Math.max(1, opts.columns ?? 3);
  const colGap = opts.colGap ?? 330;
  const rowGap = opts.rowGap ?? 260;
  const positions: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < count; i++) {
    const col = i % columns;
    const row = Math.floor(i / columns);
    positions.push({
      x: baseX + col * colGap,
      y: baseY + row * rowGap,
    });
  }
  return positions;
}

function isShotLikeRecord(item: unknown): item is Record<string, unknown> {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const rec = item as Record<string, unknown>;
  return (
    typeof rec.scene === 'string' ||
    typeof rec.visualPrompt === 'string' ||
    typeof rec.visual_prompt === 'string' ||
    typeof rec.title === 'string' ||
    typeof rec.description === 'string' ||
    typeof rec.dialogue === 'string'
  );
}

function normalizeParsedShots(rawShots: Array<Record<string, unknown>>): ScriptShot[] {
  return rawShots.map((item, idx) => ({
    id: String(item.id || `shot-${idx + 1}`),
    index: Number(item.index ?? idx + 1) || idx + 1,
    title: String(item.title || `镜头 ${idx + 1}`),
    scene: String(item.scene || item.description || item.visualPrompt || item.visual_prompt || ''),
    camera: item.camera ? String(item.camera) : undefined,
    lighting: item.lighting ? String(item.lighting) : undefined,
    characters: Array.isArray(item.characters) ? item.characters.map(String) : undefined,
    visualPrompt: String(
      item.visualPrompt || item.visual_prompt || item.scene || item.description || item.prompt || '',
    ),
    motionPrompt: item.motionPrompt
      ? String(item.motionPrompt)
      : item.motion_prompt
        ? String(item.motion_prompt)
        : undefined,
    dialogue: item.dialogue ? String(item.dialogue) : undefined,
    sfxPrompt: item.sfxPrompt
      ? String(item.sfxPrompt)
      : item.sfx_prompt
        ? String(item.sfx_prompt)
        : undefined,
    durationSec: Math.max(2, Math.min(12, Number(item.durationSec ?? item.duration ?? 5) || 5)),
  }));
}

export function buildTextNodeDataFromContent(
  rawText: string,
  filename?: string,
): {
  nodeType: 'text' | 'script';
  label: string;
  prompt: string;
  outputText: string;
  scriptShots?: ScriptShot[];
} {
  const cleaned = rawText.replace(/^\uFEFF/, '').trim();
  const ext = filename ? extractExt(filename) : '';
  const firstLine =
    cleaned
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? '';
  const fallbackLabel = firstLine
    ? firstLine.length > 28
      ? `${firstLine.slice(0, 28)}…`
      : firstLine
    : '文本素材';
  const label = filename ? extractStem(filename) : fallbackLabel;

  if (ext === '.json' && cleaned) {
    try {
      const parsed = JSON.parse(cleaned) as unknown;
      const candidateList = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === 'object' &&
            Array.isArray((parsed as { shots?: unknown }).shots)
          ? (parsed as { shots: unknown[] }).shots
          : null;
      if (candidateList && candidateList.length > 0 && candidateList.every(isShotLikeRecord)) {
        const shots = normalizeParsedShots(candidateList);
        const formatted = shots
          .map(
            (s) =>
              `Shot ${s.index} [${s.title}] (${s.durationSec}s): ${s.scene}${s.dialogue ? ` | 台词: "${s.dialogue}"` : ''}`,
          )
          .join('\n');
        return {
          nodeType: 'script',
          label,
          prompt: formatted,
          outputText: formatted,
          scriptShots: shots,
        };
      }
    } catch {
      // Fall through to plain text node when JSON is not a valid shotlist
    }
  }

  if (STRUCTURED_SCRIPT_EXTENSIONS.has(ext)) {
    return {
      nodeType: 'script',
      label,
      prompt: cleaned,
      outputText: cleaned,
    };
  }

  return {
    nodeType: 'text',
    label,
    prompt: cleaned,
    outputText: cleaned,
  };
}

export function isNodeAssetUploading(
  node: Pick<CanvasNode, 'data'> | undefined,
): boolean {
  return node?.data.uploadState === 'uploading';
}

export function projectArchiveExtension(filename: string) {
  const lower = filename.toLowerCase();
  const ext = BRAND.legacy.archiveExtensions.find(ext => lower.endsWith('.' + ext));
  return ext ? '.' + ext : undefined;
}

export function isZipArchiveFile(filename: string): boolean {
  return filename.toLowerCase().endsWith('.zip') || !!projectArchiveExtension(filename);
}

export function partitionHomeImportFiles<T extends { name: string; type?: string }>(
  files: readonly T[],
): {
  zipFile: T | null;
  validEntries: Array<{ file: T; cls: DroppedAssetClassification }>;
  unsupportedNames: string[];
} {
  if (files.length === 1 && isZipArchiveFile(files[0].name)) {
    return {
      zipFile: files[0],
      validEntries: [],
      unsupportedNames: [],
    };
  }
  const validEntries: Array<{ file: T; cls: DroppedAssetClassification }> = [];
  const unsupportedNames: string[] = [];
  for (const file of files) {
    const cls = classifyDroppedFile(file.name, file.type);
    if (cls) {
      validEntries.push({ file, cls });
    } else {
      unsupportedNames.push(file.name);
    }
  }
  return {
    zipFile: null,
    validEntries,
    unsupportedNames,
  };
}

export function deriveImportProjectName(
  entries: ReadonlyArray<{ cls: DroppedAssetClassification }>,
  locale: string,
): string {
  const fallback = locale === 'zh-CN' ? '导入画布' : 'Imported Canvas';
  if (entries.length === 0) return fallback;
  const first = entries[0].cls.label.trim().slice(0, 28) || fallback;
  if (entries.length === 1) return first;
  return locale === 'zh-CN'
    ? `${first} 等 ${entries.length} 个素材`
    : `${first} (+${entries.length - 1})`;
}
