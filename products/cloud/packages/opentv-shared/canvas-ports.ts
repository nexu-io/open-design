import type { CanvasEdge, CanvasNode, NodeType } from './types.ts';
import { inferModeFromModelId } from './model-capabilities.ts';
import {
  NODE_CONNECTION_WHITELIST,
  getNodeInputPorts,
  getNodeOutputPorts,
  type PortChannel,
  type PortSpec,
} from './canvas-port-specs.ts';

export {
  NODE_CONNECTION_WHITELIST,
  getNodeInputPorts,
  getNodeOutputPorts,
  type PortChannel,
  type PortSpec,
} from './canvas-port-specs.ts';
export {
  getQuickSpawnOptions,
  getUniversalQuickSpawnCatalog,
  type QuickSpawnOption,
  type UniversalQuickSpawnItem,
} from './canvas-quick-spawn.ts';

export function defaultTargetHandleForChannel(channel: PortChannel): string {
  switch (channel) {
    case 'text':
      return 'prompt';
    case 'image':
      return 'ref_image';
    case 'video':
      return 'video';
    case 'audio':
      return 'audio';
  }
}

export function canNodesConnect(
  sourceType: NodeType,
  targetType: NodeType,
  _targetMode?: string,
): boolean {
  const allowed = NODE_CONNECTION_WHITELIST[sourceType];
  return Array.isArray(allowed) ? allowed.includes(targetType) : false;
}

export function canvasPortMode(node: Pick<CanvasNode, 'type' | 'data'> | null | undefined) {
  const data = node?.data;
  if (!data) return undefined;
  const { mode, model } = data;
  if (node.type === 'video' && (inferModeFromModelId('video', model) === 'lipsync' ||
    ['lipsync', 'lip-sync', 'lip_sync'].includes(mode?.trim().toLowerCase() ?? ''))) return 'lipsync';
  return mode;
}

export interface ConnectionCheckResult {
  valid: boolean;
  reasonZh?: string;
  reasonEn?: string;
  channel?: PortChannel;
  resolvedSourceHandle?: string;
  resolvedTargetHandle?: string;
  labelZh?: string;
  labelEn?: string;
}

const CHANNEL_LABEL_ZH: Record<PortChannel, string> = {
  text: '文本',
  image: '图片',
  video: '视频',
  audio: '音频',
};

const CHANNEL_LABEL_EN: Record<PortChannel, string> = {
  text: 'Text',
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
};

const FALLBACK_HANDLE_LABELS: Record<string, { labelZh: string; labelEn: string }> = {
  prompt: { labelZh: '提示词', labelEn: 'Prompt' },
  first_frame: { labelZh: '首帧', labelEn: 'First Frame' },
  last_frame: { labelZh: '尾帧', labelEn: 'Last Frame' },
  ref_image: { labelZh: '参考图', labelEn: 'Reference Image' },
  video: { labelZh: '视频轨', labelEn: 'Video' },
  audio: { labelZh: '音轨', labelEn: 'Audio' },
};

export function canConnectPorts(
  sourceType: NodeType,
  sourceHandle: string | null | undefined,
  targetType: NodeType,
  targetHandle: string | null | undefined,
  targetMode?: string,
): ConnectionCheckResult {
  const sourcePorts = getNodeOutputPorts(sourceType);
  const trimmedSource = sourceHandle?.trim();
  const srcPort =
    !trimmedSource || trimmedSource === 'out'
      ? sourcePorts[0]
      : sourcePorts.find((p) => p.id === trimmedSource) ?? sourcePorts[0];

  if (!srcPort) {
    return {
      valid: false,
      reasonZh: '源节点没有可用的输出端口',
      reasonEn: 'Source node has no available output port',
    };
  }

  const targetPorts = getNodeInputPorts(targetType, targetMode);
  const trimmedTarget = targetHandle?.trim();

  let tgtPort: PortSpec | undefined;
  if (!trimmedTarget || trimmedTarget === 'in') {
    tgtPort = targetPorts.find((p) => p.channel === srcPort.channel);
    if (!tgtPort) {
      return {
        valid: false,
        reasonZh: `无法连接：目标节点不支持接收${CHANNEL_LABEL_ZH[srcPort.channel]}输入`,
        reasonEn: `Incompatible: target node does not accept ${CHANNEL_LABEL_EN[srcPort.channel].toLowerCase()} input`,
      };
    }
  } else {
    tgtPort = targetPorts.find((p) => p.id === trimmedTarget);
    if (!tgtPort) {
      return {
        valid: false,
        reasonZh: `无法连接：目标节点当前模式不存在端口「${trimmedTarget}」`,
        reasonEn: `Incompatible: target port "${trimmedTarget}" does not exist in current mode`,
      };
    }
  }

  if (srcPort.channel !== tgtPort.channel) {
    return {
      valid: false,
      reasonZh: `通道不匹配：${CHANNEL_LABEL_ZH[srcPort.channel]}输出不能连接到「${tgtPort.labelZh}」（${CHANNEL_LABEL_ZH[tgtPort.channel]}）端口`,
      reasonEn: `Channel mismatch: ${CHANNEL_LABEL_EN[srcPort.channel]} output cannot connect to "${tgtPort.labelEn}" (${CHANNEL_LABEL_EN[tgtPort.channel]}) port`,
    };
  }

  return {
    valid: true,
    channel: srcPort.channel,
    resolvedSourceHandle: srcPort.id,
    resolvedTargetHandle: tgtPort.id,
    labelZh: tgtPort.labelZh,
    labelEn: tgtPort.labelEn,
  };
}

export function getEdgeSemanticBadge(
  edge: CanvasEdge,
  nodesById: Map<string, CanvasNode>,
  isZh: boolean,
): { label?: string; channel: PortChannel } {
  const sourceNode = nodesById.get(edge.source);
  const targetNode = nodesById.get(edge.target);

  if (sourceNode && targetNode) {
    const check = canConnectPorts(
      sourceNode.type,
      edge.sourceHandle,
      targetNode.type,
      edge.targetHandle,
      canvasPortMode(targetNode),
    );
    if (check.valid && check.channel) {
      return {
        label: isZh ? check.labelZh : check.labelEn,
        channel: check.channel,
      };
    }

    const fallbackChannel = getNodeOutputPorts(sourceNode.type)[0]?.channel ?? 'text';
    const trimmedTarget = edge.targetHandle?.trim();
    const fallbackHandleMeta = trimmedTarget ? FALLBACK_HANDLE_LABELS[trimmedTarget] : undefined;
    return {
      label: fallbackHandleMeta
        ? isZh
          ? fallbackHandleMeta.labelZh
          : fallbackHandleMeta.labelEn
        : edge.label,
      channel: fallbackChannel,
    };
  }

  if (sourceNode) {
    const channel = getNodeOutputPorts(sourceNode.type)[0]?.channel ?? 'text';
    return { label: edge.label, channel };
  }

  return { label: edge.label, channel: 'text' };
}

export interface ReconcileModeEdgesResult {
  edges: CanvasEdge[];
  remappedCount: number;
  removedCount: number;
}

export function reconcileEdgesForNodeMode(
  targetNode: CanvasNode,
  edges: CanvasEdge[],
  nodesById: Map<string, CanvasNode>,
): ReconcileModeEdgesResult {
  const mode = canvasPortMode(targetNode);
  const inputPorts = getNodeInputPorts(targetNode.type, mode);
  const preserveSources = targetNode.type === 'video' && mode === 'lipsync';
  const inputPortById = new Map(inputPorts.map((p) => [p.id, p]));
  const occupiedSingleSlots = new Set<string>();
  let remappedCount = 0;
  let removedCount = 0;
  const nextEdges: CanvasEdge[] = [];

  for (const edge of edges) {
    if (edge.target !== targetNode.id) {
      nextEdges.push(edge);
      continue;
    }

    const srcNode = nodesById.get(edge.source);
    if (!srcNode) {
      nextEdges.push(edge);
      continue;
    }

    const srcPorts = getNodeOutputPorts(srcNode.type);
    const srcPort =
      (edge.sourceHandle && edge.sourceHandle !== 'out'
        ? srcPorts.find((p) => p.id === edge.sourceHandle)
        : undefined) ?? srcPorts[0];
    if (!srcPort) {
      removedCount += 1;
      continue;
    }

    const existingPort = edge.targetHandle ? inputPortById.get(edge.targetHandle) : undefined;
    if (existingPort && existingPort.channel === srcPort.channel) {
      if (!existingPort.multiple && !preserveSources) {
        if (occupiedSingleSlots.has(existingPort.id)) {
          removedCount += 1;
          continue;
        }
        occupiedSingleSlots.add(existingPort.id);
      }
      nextEdges.push(edge);
      continue;
    }

    const candidate =
      inputPorts.find(
        (p) => p.channel === srcPort.channel && (preserveSources || p.multiple || !occupiedSingleSlots.has(p.id)),
      ) ?? null;

    if (!candidate) {
      removedCount += 1;
      continue;
    }

    if (!candidate.multiple) {
      occupiedSingleSlots.add(candidate.id);
    }
    remappedCount += 1;
    nextEdges.push({
      ...edge,
      sourceHandle: srcPort.id,
      targetHandle: candidate.id,
    });
  }

  // When switching a video node into image-to-video, an incoming edge that previously
  // targeted `ref_image` (e.g. from reference-to-video) would otherwise keep `ref_image`
  // while leaving `first_frame` empty and failing first-frame validation.
  if (
    targetNode.type === 'video' &&
    mode === 'image-to-video' &&
    !occupiedSingleSlots.has('first_frame') &&
    !targetNode.data?.inputAssets?.some(
      (a) => a.kind === 'image' && a.role === 'first_frame',
    )
  ) {
    const promoteIdx = nextEdges.findIndex(
      (e) => e.target === targetNode.id && e.targetHandle === 'ref_image',
    );
    if (promoteIdx >= 0) {
      nextEdges[promoteIdx] = {
        ...nextEdges[promoteIdx],
        targetHandle: 'first_frame',
      };
      remappedCount += 1;
    }
  }

  return {
    edges: remappedCount > 0 || removedCount > 0 ? nextEdges : edges,
    remappedCount,
    removedCount,
  };
}

export type ConnectionPlanResult =
  | { status: 'invalid'; check: ConnectionCheckResult }
  | {
      status: 'duplicate';
      resolvedSourceHandle: string | null;
      resolvedTargetHandle: string | null;
    }
  | {
      status: 'connect';
      resolvedSourceHandle: string | null;
      resolvedTargetHandle: string | null;
      replaceEdgeIds: string[];
    };

function resolveEffectiveOutputPort(
  sourceType: NodeType,
  sourceHandle: string | null | undefined,
): PortSpec | undefined {
  const sourcePorts = getNodeOutputPorts(sourceType);
  const trimmed = sourceHandle?.trim();
  if (!trimmed || trimmed === 'out') return sourcePorts[0];
  return sourcePorts.find((p) => p.id === trimmed) ?? sourcePorts[0];
}

function resolveEffectiveTargetPort(
  targetPorts: PortSpec[],
  sourceChannel: PortChannel | undefined,
  targetHandle: string | null | undefined,
): PortSpec | undefined {
  const trimmed = targetHandle?.trim();
  if (!trimmed || trimmed === 'in') {
    return sourceChannel ? targetPorts.find((p) => p.channel === sourceChannel) : undefined;
  }
  return targetPorts.find((p) => p.id === trimmed);
}

export function resolveConnectionPlan(
  edges: CanvasEdge[],
  srcNode: CanvasNode,
  tgtNode: CanvasNode,
  sourceHandle?: string | null,
  targetHandle?: string | null,
  nodesById?: Map<string, CanvasNode>,
): ConnectionPlanResult {
  const check = canConnectPorts(
    srcNode.type,
    sourceHandle,
    tgtNode.type,
    targetHandle,
    canvasPortMode(tgtNode),
  );
  if (!check.valid) {
    return { status: 'invalid', check };
  }

  const resolvedSourceHandle = check.resolvedSourceHandle ?? sourceHandle ?? null;
  let resolvedTargetHandle = check.resolvedTargetHandle ?? targetHandle ?? null;
  const tgtInputPorts = getNodeInputPorts(tgtNode.type, canvasPortMode(tgtNode));
  const hasExplicitTargetHandle = Boolean(targetHandle?.trim() && targetHandle.trim() !== 'in');

  const effectiveTargetHandleForEdge = (edge: CanvasEdge): string | null => {
    const raw = edge.targetHandle?.trim();
    if (raw && raw !== 'in') return raw;
    const edgeSrc = edge.source === srcNode.id ? srcNode : nodesById?.get(edge.source);
    const edgeSrcPort = edgeSrc ? resolveEffectiveOutputPort(edgeSrc.type, edge.sourceHandle) : undefined;
    return (
      resolveEffectiveTargetPort(tgtInputPorts, edgeSrcPort?.channel, edge.targetHandle)?.id ?? null
    );
  };

  if (!hasExplicitTargetHandle && resolvedTargetHandle && check.channel) {
    const alreadyConnectedSameChannel = edges.some((e) => {
      if (e.source !== srcNode.id || e.target !== tgtNode.id) return false;
      const existingSrcPort = resolveEffectiveOutputPort(srcNode.type, e.sourceHandle);
      if ((existingSrcPort?.id ?? null) !== resolvedSourceHandle) return false;
      const existingTgtPort = resolveEffectiveTargetPort(
        tgtInputPorts,
        existingSrcPort?.channel,
        e.targetHandle,
      );
      return existingTgtPort?.channel === check.channel;
    });
    if (alreadyConnectedSameChannel) {
      return { status: 'duplicate', resolvedSourceHandle, resolvedTargetHandle };
    }

    const initialPort = tgtInputPorts.find((p) => p.id === resolvedTargetHandle);
    const isInitialOccupied =
      initialPort &&
      !initialPort.multiple &&
      edges.some(
        (e) => e.target === tgtNode.id && effectiveTargetHandleForEdge(e) === resolvedTargetHandle,
      );
    if (isInitialOccupied) {
      const freeSameChannel = tgtInputPorts.find(
        (p) =>
          p.channel === check.channel &&
          p.id !== resolvedTargetHandle &&
          (p.multiple ||
            !edges.some((e) => e.target === tgtNode.id && effectiveTargetHandleForEdge(e) === p.id)),
      );
      if (freeSameChannel) {
        resolvedTargetHandle = freeSameChannel.id;
      }
    }
  }

  const exists = edges.some((e) => {
    if (e.source !== srcNode.id || e.target !== tgtNode.id) return false;
    const existingSrcId = resolveEffectiveOutputPort(srcNode.type, e.sourceHandle)?.id ?? null;
    const existingTgtId = effectiveTargetHandleForEdge(e);
    return existingSrcId === resolvedSourceHandle && existingTgtId === resolvedTargetHandle;
  });
  if (exists) {
    return { status: 'duplicate', resolvedSourceHandle, resolvedTargetHandle };
  }

  const tgtPort = resolvedTargetHandle
    ? tgtInputPorts.find((p) => p.id === resolvedTargetHandle)
    : undefined;
  const replaceEdgeIds =
    tgtPort && !tgtPort.multiple
      ? edges
          .filter(
            (e) => e.target === tgtNode.id && effectiveTargetHandleForEdge(e) === resolvedTargetHandle,
          )
          .map((e) => e.id)
      : [];

  return {
    status: 'connect',
    resolvedSourceHandle,
    resolvedTargetHandle,
    replaceEdgeIds,
  };
}
