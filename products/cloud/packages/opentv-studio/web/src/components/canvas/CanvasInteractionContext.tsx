import { createContext, useContext } from 'react';
import type { PortChannel } from '@shared/canvas-ports';
import type { getDirectorBranches } from '@shared/canvas-graph';
import type { NodeType } from '@shared/types';

export interface ActiveConnectState {
  nodeId: string;
  nodeType: NodeType;
  nodeMode?: string;
  handleId: string | null;
  handleType: 'source' | 'target';
  channel: PortChannel;
}

export interface PendingConnectState {
  nodeId: string;
  handleId: string | null;
  direction: 'downstream' | 'upstream';
}

export interface PortQuickAddPayload {
  nodeId: string;
  nodeType: NodeType;
  nodeLabel: string;
  nodeMode?: string;
  direction: 'downstream' | 'upstream';
  handleId: string;
  clientX: number;
  clientY: number;
}

export interface CanvasInteractionContextValue {
  attachMediaOnClick?: boolean;
  directorBranches?: ReturnType<typeof getDirectorBranches>;
  activeConnect: ActiveConnectState | null;
  pendingConnect: PendingConnectState | null;
  onPortQuickAdd: (payload: PortQuickAddPayload) => void;
}

const DEFAULT_VALUE: CanvasInteractionContextValue = {
  activeConnect: null,
  pendingConnect: null,
  onPortQuickAdd: () => {},
};

export const CanvasInteractionContext =
  createContext<CanvasInteractionContextValue>(DEFAULT_VALUE);

export function useCanvasInteraction(): CanvasInteractionContextValue {
  return useContext(CanvasInteractionContext);
}
