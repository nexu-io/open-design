import type { AspectRatio, CanvasNodeData, NodeType } from '../../../../opentv-shared/types.ts';

/**
 * Node types whose generation pipeline operates purely on text/structured JSON
 * rather than image/video pixel dimensions, negative prompts, or random seeds.
 */
export function isTextOnlyNodeType(nodeType: NodeType | string | undefined): boolean {
  return nodeType === 'text' || nodeType === 'script' || nodeType === 'director';
}

/**
 * Builds default media specification fields (`aspectRatio`, `resolution`) for a newly
 * created canvas node without polluting text/script/audio nodes with unused image specs.
 *
 * - `text`, `script`, `audio`: omit both `aspectRatio` and `resolution`.
 * - `director`: keep `aspectRatio` (used as shot-breakdown target frame ratio) without `resolution`.
 * - `image`: `{ aspectRatio, resolution: '1K' }`.
 * - `video`, `editor`, `stage3d`: `{ aspectRatio, resolution: '720p' }`.
 */
export function defaultNodeMediaSpecs(
  nodeType: NodeType,
  aspectRatio: AspectRatio,
): Pick<CanvasNodeData, 'aspectRatio' | 'resolution'> {
  if (nodeType === 'audio' || nodeType === 'text' || nodeType === 'script') {
    return {};
  }
  if (nodeType === 'director') {
    return { aspectRatio };
  }
  return {
    aspectRatio,
    resolution: nodeType === 'image' ? '1K' : '720p',
  };
}

/**
 * Whether a canvas node's `data.aspectRatio` represents an authored frame ratio
 * when inferring a project's aspect ratio from legacy canvas documents.
 */
export function canNodeCarryProjectAspectRatio(nodeType: unknown): boolean {
  return nodeType !== 'text' && nodeType !== 'script' && nodeType !== 'audio';
}

export interface NodeDockControlVisibility {
  isTextOnly: boolean;
  showParamsButton: boolean;
  showNegativeAndSeed: boolean;
}

/**
 * Determines which media-specific controls render in `StandardNodeParamDock`.
 * Text/script/director nodes hide image/video spec controls and negative/seed inputs,
 * and only expose the take switcher popover when multiple generated takes exist.
 */
export function resolveNodeDockControlVisibility(
  nodeType: NodeType,
  takeCount: number,
): NodeDockControlVisibility {
  const isTextOnly = isTextOnlyNodeType(nodeType);
  return {
    isTextOnly,
    showParamsButton: !isTextOnly || takeCount > 1,
    showNegativeAndSeed: !isTextOnly,
  };
}

export function formatTextNodeTakeButtonLabel(
  currentTakeIndex: number,
  takeCount: number,
  isZh: boolean,
): string {
  const safeTotal = Math.max(1, takeCount);
  const safeCurrent = Math.min(Math.max(0, currentTakeIndex), safeTotal - 1) + 1;
  return isZh ? `版本 v${safeCurrent}/${safeTotal}` : `Take v${safeCurrent}/${safeTotal}`;
}
