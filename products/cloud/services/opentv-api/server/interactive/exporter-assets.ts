import { readFile, stat } from 'node:fs/promises';
import { localAssetLocation } from '../../../../packages/opentv-shared/asset-urls.ts';
import type { InteractiveStoryDocument } from '../../../../packages/opentv-shared/interactive-types.ts';
import { mimeTypeFromFilename, type ProjectStore } from '../projects/store.ts';

const STRUCTURAL_KEYS = new Set([
  'id', 'projectId', 'startNodeId', 'targetNodeId', 'nextNodeId',
  'timeoutChoiceId', 'timeoutTargetNodeId', 'successTargetNodeId', 'failTargetNodeId',
  'variableId', 'sourceCanvasNodeId', 'sourceCanvasId', 'sourceShotId',
  'eventId', 'choiceId', 'nodeId', 'edgeKey', 'endingId', 'sourceNodeId', 'templateId',
]);

export function sanitizeExportText(value: string) {
  return value
    .replace(/(?:https?:\/\/|file:\/+|[a-z]:[\\/]|\\\\|\/(?:Users|home|private|tmp|var|mnt|Volumes|opt|root|etc|usr|bin|sbin|System|Library)\/|\/api\/(?:opentv\/)?projects\/)[^\s"'<>]*/gi, '')
    .replace(/(?:\bBearer\s+|(?:api[_-]?key|token|secret|pass(?:word|wd)|authorization)\s*[:=]\s*)\S+/gi, '[redacted]');
}

/**
 * Projects a validated story document down to the strict playback allowlist so public shares
 * and offline exports never leak creator prompts, cast recipes, model/provider logs, local
 * project/canvas IDs, editor coordinates, or ad-hoc authoring notes.
 */
export function sanitizeStoryForPublicExport(story: InteractiveStoryDocument): Record<string, unknown> {
  return {
    schemaVersion: story.schemaVersion,
    storyVersion: story.storyVersion,
    id: story.id,
    title: story.title,
    ...(story.description ? { description: story.description } : {}),
    aspectRatio: story.aspectRatio,
    ...(story.defaultBranchMode ? { defaultBranchMode: story.defaultBranchMode } : {}),
    ...(story.coverAssetPath ? { coverAssetPath: story.coverAssetPath } : {}),
    ...(story.coverUrl ? { coverUrl: story.coverUrl } : {}),
    startNodeId: story.startNodeId,
    variables: story.variables.map(variable => ({
      id: variable.id,
      name: variable.name,
      type: variable.type,
      initialValue: variable.initialValue,
      ...(variable.min !== undefined ? { min: variable.min } : {}),
      ...(variable.max !== undefined ? { max: variable.max } : {}),
      ...(variable.showInHud !== undefined ? { showInHud: variable.showInHud } : {}),
      ...(variable.hudLabel ? { hudLabel: variable.hudLabel } : {}),
    })),
    nodes: story.nodes.map(node => ({
      id: node.id,
      code: node.code,
      title: node.title,
      role: node.role,
      ...(node.summary ? { summary: node.summary } : {}),
      ...(node.speaker ? { speaker: node.speaker } : {}),
      ...(node.dialogue ? { dialogue: node.dialogue } : {}),
      ...(node.subtitles?.length ? { subtitles: node.subtitles } : {}),
      position: { x: 0, y: 0 },
      media: {
        kind: node.media.kind,
        ...(node.media.assetPath ? { assetPath: node.media.assetPath } : {}),
        ...(node.media.url ? { url: node.media.url } : {}),
        ...(node.media.posterPath ? { posterPath: node.media.posterPath } : {}),
        ...(node.media.posterUrl ? { posterUrl: node.media.posterUrl } : {}),
        ...(node.media.audioPath ? { audioPath: node.media.audioPath } : {}),
        ...(node.media.audioUrl ? { audioUrl: node.media.audioUrl } : {}),
        durationMs: node.media.durationMs,
        ...(node.media.trimStartMs !== undefined ? { trimStartMs: node.media.trimStartMs } : {}),
        ...(node.media.trimEndMs !== undefined ? { trimEndMs: node.media.trimEndMs } : {}),
      },
      ...(node.nextNodeId !== undefined ? { nextNodeId: node.nextNodeId } : {}),
      choices: node.choices,
      ...(node.choiceTrigger ? { choiceTrigger: node.choiceTrigger } : {}),
      ...(node.branchInteraction ? { branchInteraction: node.branchInteraction } : {}),
      events: node.events,
      ...(node.ending ? { ending: node.ending } : {}),
    })),
  };
}

export function portableJson(value: unknown, external?: Set<string>) {
  return JSON.stringify(value, (key, field) => {
    if (typeof field !== 'string') return field;
    if (STRUCTURAL_KEYS.has(key)) return field;
    if (external?.has(field) && ['url', 'posterUrl', 'audioUrl', 'coverUrl'].includes(key)) return field;
    return sanitizeExportText(field);
  }).replaceAll('<', '\\u003c');
}

function safeCodePoint(codePoint: number): string {
  return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
    ? String.fromCodePoint(codePoint)
    : '';
}

function decodeEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);?/g, (_, dec) => safeCodePoint(parseInt(dec, 10)));
}

export function sanitizeSvgBytes(bytes: Buffer): Buffer {
  let cleaned = bytes.toString('utf8');
  // Iterate to a fixed point so nested tag smuggling (e.g. <sc<script/>ript>) or XML namespace prefixes cannot reassemble active content.
  const nsTag = '(?:[a-z0-9_.-]+:)?';
  const activeBlocks = new RegExp(
    `<(${nsTag}(?:script|foreignObject|animate\\w*|set|iframe|object|embed|handler))\\b[\\s\\S]*?<\\/\\1\\s*>`,
    'gi',
  );
  const activeOpenOrSelfClosing = new RegExp(
    `<\\/?${nsTag}(?:script|foreignObject|animate\\w*|set|iframe|object|embed|handler)\\b[^>]*\\/?>`,
    'gi',
  );
  for (let pass = 0; pass < 16; pass++) {
    const next = cleaned
      .replace(/<!DOCTYPE\b[^>[\]]*(?:\[[\s\S]*?\])?\s*>/gi, '')
      .replace(/<!DOCTYPE\b[^>]*>/gi, '')
      .replace(/<!ENTITY\b[^>]*>/gi, '')
      .replace(/<\?xml-stylesheet\b[\s\S]*?\?>/gi, '')
      .replace(activeBlocks, '')
      .replace(activeOpenOrSelfClosing, '')
      .replace(/[\s/]+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s/>]+)/gi, '')
      .replace(
        /(\b(?:[a-z0-9_.-]+:)?href\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s/>]+))/gi,
        (match, prefix: string, dq?: string, sq?: string, bare?: string) => {
          const value = dq ?? sq ?? bare ?? '';
          const normalized = decodeEntities(value).replace(/[\u0000-\u0020]+/g, '').toLowerCase();
          if (/^(?:javascript:|vbscript:|data:(?!image\/(?:png|jpe?g|webp|gif)))/.test(normalized)) {
            return `${prefix}""`;
          }
          return match;
        },
      );
    if (next === cleaned) break;
    cleaned = next;
  }
  return Buffer.from(cleaned, 'utf8');
}

export const exportMediaExtensions = new Map(['png', 'jpg', 'webp', 'gif', 'avif', 'svg', 'bmp', 'mp4', 'mov', 'webm', 'm4v',
  'mkv', 'avi', 'mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac'].map(ext => [mimeTypeFromFilename(`file.${ext}`), ext]));

export async function readExportMedia(store: ProjectStore, projectId: string, source: string) {
  if (source.startsWith('data:')) {
    const match = /^data:([\w.+/-]+)(?:;charset=[\w-]+)?(;base64)?,(.*)$/is.exec(source);
    if (!match || !exportMediaExtensions.has(match[1])) throw new Error('Unsupported embedded media.');
    const rawBytes = match[2] ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]));
    const bytes = match[1].toLowerCase() === 'image/svg+xml' ? sanitizeSvgBytes(rawBytes) : rawBytes;
    return { mime: match[1], bytes };
  }
  const { sourceProjectId, relativePath } = localAssetLocation({ relativePath: source, url: source });
  if (!relativePath || (sourceProjectId && sourceProjectId !== projectId)) throw new Error('Invalid asset.');
  const mime = mimeTypeFromFilename(relativePath);
  if (!exportMediaExtensions.has(mime)) throw new Error('Unsupported media.');
  const absolute = await store.resolveAssetAbsolutePath(projectId, relativePath);
  if (!(await stat(absolute)).isFile()) throw new Error('Invalid file.');
  const rawBytes = await readFile(absolute);
  const bytes = mime === 'image/svg+xml' ? sanitizeSvgBytes(rawBytes) : rawBytes;
  return { mime, bytes };
}
