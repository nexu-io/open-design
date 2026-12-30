// The editor owns the graph. Keep the initial layout for older clients and first import.
export type AgentCanvasEditor = { projectId: string; canvasId: string; workspaceId: string };
export type AgentCanvasLayout = {
  editor?: AgentCanvasEditor;
  positions: { id: string; x: number; y: number }[];
  edges: { source: string; target: string }[];
};

export function emptyAgentCanvas(): AgentCanvasLayout {
  return { positions: [], edges: [] };
}

export function parseAgentCanvas(value: unknown): AgentCanvasLayout {
  const data = value as Partial<AgentCanvasLayout> | null;
  const validId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 512;
  if (!Array.isArray(data?.positions) || !Array.isArray(data.edges)
    || data.positions.length > 500 || data.edges.length > 1000) throw new Error('Invalid canvas layout');
  const positions = data.positions.map(item => {
    if (!validId(item?.id) || !Number.isFinite(item.x) || !Number.isFinite(item.y)) throw new Error('Invalid canvas position');
    return { id: item.id, x: item.x, y: item.y };
  });
  const edges = data.edges.map(edge => {
    if (!validId(edge?.source) || !validId(edge.target) || edge.source === edge.target) throw new Error('Invalid canvas connection');
    return { source: edge.source, target: edge.target };
  });
  if (data.editor === undefined) return { positions, edges };
  const { projectId, canvasId, workspaceId } = data.editor ?? {};
  if (![projectId, canvasId, workspaceId].every(id => typeof id === 'string' && /^[\w-]{1,128}$/.test(id))) {
    throw new Error('Invalid canvas editor');
  }
  return { positions, edges, editor: { projectId, canvasId, workspaceId } };
}

export const CANVAS_MEDIA_GUIDANCE = 'This is a general SuperAgent canvas. Default to standalone multimodal generation for image, audio and video requests, including image-to-video using the selected references. Present the actual media assets. For a simple video request do not start a Motion or TV project. Use Motion when the user requests a timeline, editable video project, Motion template or Motion Studio. Keep other requests in their normal workflows and follow all existing approval and spending rules.';
