// Only send durable workspace IDs or relative, read-only Studio media paths to the editor.
export type AgentCanvasMedia = {
  key: string;
  type: 'image' | 'video' | 'audio';
  title: string;
  assetId?: string;
  versionId?: string;
  path?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  duration?: number;
  audioKind?: 'music' | 'sfx' | 'speech' | 'upload';
  position?: { x: number; y: number };
  inputs: string[];
  /** Another identity for this output, e.g. an export's pinned library copy. */
  alternateKey?: string;
  needsLibraryReference?: boolean;
};

export type AgentMediaBatch = {
  type: 'opentv:agent-media';
  projectId: string;
  canvasId: string;
  workspaceId: string;
  media: AgentCanvasMedia[];
  /** Already-imported file outputs without a usable composer attachment. */
  needsLibraryReference?: string[];
  legacyLinks?: { key: string; inputs: string[] }[];
};

export type AgentMediaFocus = Pick<AgentMediaBatch, 'projectId' | 'canvasId' | 'workspaceId'> & {
  type: 'opentv:agent-focus';
  key: string;
  nonce: number;
};

export function workspaceMediaKey(id: string, version?: string) {
  return JSON.stringify(['asset', id, version]);
}

export function isAgentMediaPath(path?: string): path is string {
  if (!path || path.includes('\\') || path.includes('#') || /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path)) return false;
  if (/^\/(?:cloud-api|motion-api)\/super-agent\/file-content\?/.test(path)) {
    const params = new URLSearchParams(path.slice(path.indexOf('?') + 1));
    return params.get('raw') === '1' && !!params.get('path') && !!params.get('chatId');
  }
  if (/^\/motion-api\/design\/projects\/[\w-]+\/exports\/[\w-]+\?download=1$/.test(path)) return true;
  if (/^\/motion-api\/games\/[\w-]+\/play\/assets\//.test(path)) {
    return !/%(?:2f|5c|00)/i.test(path)
      && /^\/motion-api\/games\/[\w-]+\/play\/assets\/(?:[^/?]+\/)*[^/?]+\.(?:png|jpe?g|webp|gif|avif|mp4|mov|webm|mp3|wav|ogg|flac|m4a|aac)(?:\?v=[^&]*)?$/i.test(path);
  }
  return /^\/(?:cloud-api|motion-api)\/super-agent\/(?:uploads\/[^/?]+|(?:chats\/[^/?]+\/)?(?:files?|artifacts)(?:\/[^?]*)?)(?:\?.*)?$/.test(path)
    || /^\/motion-api\/exports\/[^/?]+\/(?:play|view|download|file)$/.test(path);
}
