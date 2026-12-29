/**
 * Pure SSOT helper for auto-focusing a freshly created single-node starter canvas
 * (e.g. Seedance 2.6 "Try Now" video node or AI Remix starter brief node) across
 * cross-iframe companion mounts so its NodeParamDock opens immediately with prefilled copy.
 */

export interface StarterFocusNodeLike {
  readonly id: string;
  readonly type?: string;
  readonly data?: {
    readonly prompt?: string;
    readonly status?: string;
    readonly outputAssets?: readonly unknown[];
  };
}

const STARTER_FOCUSABLE_NODE_TYPES = new Set(['video', 'image', 'text', 'script', 'audio']);

/**
 * Returns the starter node ID to auto-select & focus when a canvas has:
 * - No node currently selected
 * - Exactly 1 node of a prompt-editable type (`video`/`image`/`text`/`script`/`audio`)
 * - Non-empty prefilled `data.prompt`
 * - No completed output assets yet (so revisiting finished canvases does not hijack selection)
 */
export function resolveAutoFocusStarterNodeId(
  nodes: readonly StarterFocusNodeLike[] | undefined,
  selectedNodeIds: readonly string[] | undefined,
): string | null {
  if (!nodes || nodes.length !== 1) return null;
  if (selectedNodeIds && selectedNodeIds.length > 0) return null;
  const [only] = nodes;
  if (!only?.id) return null;
  const nodeType = (only.type ?? '').trim().toLowerCase();
  if (nodeType && !STARTER_FOCUSABLE_NODE_TYPES.has(nodeType)) return null;
  const prompt = typeof only.data?.prompt === 'string' ? only.data.prompt.trim() : '';
  if (!prompt) return null;
  if (only.data?.status === 'completed') return null;
  if (Array.isArray(only.data?.outputAssets) && only.data.outputAssets.length > 0) return null;
  return only.id;
}
