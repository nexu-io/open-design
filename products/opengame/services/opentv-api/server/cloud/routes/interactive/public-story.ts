import type { InteractiveStoryDocument } from '../../../../../../packages/opentv-shared/interactive-types.ts';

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

export function portableJson(value: unknown) {
  return JSON.stringify(value, (key, field) => {
    if (typeof field !== 'string') return field;
    if (STRUCTURAL_KEYS.has(key)) return field;
    return sanitizeExportText(field);
  }).replaceAll('<', '\\u003c');
}
