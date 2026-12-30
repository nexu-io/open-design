import { parseAgentCanvas, type AgentCanvasLayout } from '../../../shared/agent-canvas';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { notifyStorage, readStorage, storageKeys, subscribeStorage, writeStorage } from '../gameHostBoundary/storage';

export const CANVAS_TAB_ID = '__agent_canvas__';

export type CanvasFocusProps = {
  focus?: { artifactId: string; nonce: number };
  onFocusResult?: (nonce: number, found: boolean) => void;
};

// A turn or stream update can omit the layout. Keep server layouts in memory
// for this authenticated cache generation only, separate from local-only saves.
const serverLayouts = new Map<string, AgentCanvasLayout>();
let serverOwner: string | undefined;
export function retainCanvas(owner: string, chat: SuperAgentChat): SuperAgentChat {
  if (serverOwner !== owner) {
    serverLayouts.clear();
    serverOwner = owner;
  }
  if (chat.canvas) {
    serverLayouts.set(chat.id, chat.canvas);
    return chat;
  }
  const canvas = serverLayouts.get(chat.id);
  return canvas ? { ...chat, canvas } : chat;
}

// Local Studio can be proxied to an older API that doesn't echo the new field.
// Never cache URLs, prompts or file contents in browser storage.
const prefix = 'motion.agent.canvas.';
const legacyKeys = new Map<string, Map<string, string>>();

// Index old epoch-specific keys once, not on every streaming update.
function legacyCanvasKey(scope: string, chatId: string) {
  let keys = legacyKeys.get(scope);
  if (!keys) {
    keys = new Map();
    for (const key of storageKeys('local', prefix)) {
      try {
        const [owner, id] = JSON.parse(key.slice(prefix.length));
        if (typeof owner === 'string' && /\|\d+$/.test(owner) && owner.replace(/\|\d+$/, '') === scope) {
          keys.set(id, key);
        }
      } catch { /* Ignore malformed storage entries. */ }
    }
    legacyKeys.set(scope, keys);
  }
  return keys.get(chatId);
}

const fallback = new Map<string, AgentCanvasLayout>();
function canvasScope(owner: string) {
  return /^cloud:.+\|\d+$/.test(owner) ? owner.slice(0, owner.lastIndexOf('|')) : owner;
}

// Older servers only stored the binding in the browser. Include sessions
// created before the storage key stopped using the per-reload cache epoch.
export function localCanvasProjectIds(identity: string, workspaceId: string) {
  const ids = new Set<string>();
  if (!identity || !workspaceId) return ids;
  const keys = new Set(fallback.keys());
  try {
    for (const key of storageKeys('local', prefix)) keys.add(key);
  } catch { /* Storage may be disabled. */ }
  for (const key of keys) {
    try {
      const [owner, chatId] = JSON.parse(key.slice(prefix.length));
      if (typeof owner !== 'string' || typeof chatId !== 'string' || canvasScope(owner) !== 'cloud:' + identity) continue;
      const layout = fallback.get(key) ?? parseAgentCanvas(JSON.parse(readStorage('local', key) ?? 'null'));
      if (layout.editor?.workspaceId === workspaceId) ids.add(layout.editor.projectId);
    } catch { /* Skip a malformed entry without dropping other projects. */ }
  }
  return ids;
}

export function subscribeCanvasBindings(listener: () => void) {
  return subscribeStorage('local', ({ key }) => {
    if (key === null || key.startsWith(prefix)) listener();
  });
}

export function localCanvas(owner: string, chatId: string, layout?: AgentCanvasLayout) {
  // Cache epochs change on reload. Only a verified account/workspace can
  // share a local layout between epochs, never an unresolved cloud identity.
  const scope = canvasScope(owner);
  const key = prefix + JSON.stringify([scope, chatId]);
  const previousProjectId = fallback.get(key)?.editor?.projectId;
  if (layout) fallback.set(key, layout);
  try {
    if (layout) writeStorage('local', key, JSON.stringify(layout));
    else if (!fallback.has(key)) {
      let stored = readStorage('local', key);
      if (!stored && scope !== owner) {
        const legacy = legacyCanvasKey(scope, chatId);
        if (legacy) stored = readStorage('local', legacy);
      }
      if (stored) fallback.set(key, parseAgentCanvas(JSON.parse(stored)));
    }
  } catch { /* An in-memory layout is still available for this session. */ }
  if (layout && layout.editor?.projectId !== previousProjectId) notifyStorage('local', key);
  return fallback.get(key);
}
