import { WorkflowFailures } from './WorkflowFailures';
import { useScopedTimeout } from '../common/useScopedTimeout';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  applyEdgeChanges,
  applyNodeChanges,
  getBezierPath,
  useNodesInitialized,
  useReactFlow,
  useStore,
  useViewport,
  type Connection,
  type Edge,
  type EdgeChange,
  type EdgeTypes,
  type FinalConnectionState,
  type IsValidConnection,
  type Node,
  type NodeChange,
  type NodeTypes,
  type OnConnectStartParams,
} from '@xyflow/react';
import reactFlowCss from '@xyflow/react/dist/style.css?inline';
import RiArrowGoBackLine from 'open-design-ui/icons/arrow-go-back-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiVideoLine from 'open-design-ui/icons/video-line';
import RiCursorLine from 'open-design-ui/icons/cursor-line';
import RiFolderAddLine from 'open-design-ui/icons/folder-add-line';
import RiHistoryLine from 'open-design-ui/icons/history-line';
import RiImageAddLine from 'open-design-ui/icons/image-add-line';
import RiRhythmLine from 'open-design-ui/icons/rhythm-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import RiUpload2Line from 'open-design-ui/icons/upload-2-line';
import { Alert } from 'open-design-ui/alert';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import {
  ASSET_UPLOAD_ACCEPT,
  buildTextNodeDataFromContent,
  computeDropPositions,
  inferAspectRatioFromDimensions,
  isNodeAssetUploading,
  isZipArchiveFile,
} from '@shared/asset-drop';
import { isExternalAssetUrl } from '@shared/asset-urls';
import { DEFAULT_MODEL_BY_MODALITY } from '@shared/model-presets';
import { addNodeStylePreset } from '@shared/node-presets';
import {
  computeCompactAutoLayout,
  computeNonOverlappingPosition,
  computeQuickSpawnPosition,
  findDownstreamNodeIds,
  getDefaultNodeDimensions,
  getDirectorBranches,
  getStaleNodeIds,
} from '@shared/canvas-graph';
import {
  canConnectPorts,
  canNodesConnect,
  canvasPortMode,
  getEdgeSemanticBadge,
  getNodeInputPorts,
  getNodeOutputPorts,
  getUniversalQuickSpawnCatalog,
  type PortChannel,
  type UniversalQuickSpawnItem,
} from '@shared/canvas-ports';
import type {
  AssetItem,
  CanvasEdge,
  CanvasNode,
  CanvasNodeData,
  MaterialPreset,
  NodeType,
} from '@shared/types';
import { api } from '@/api/client';
import { cloudEnabled, isCloud } from '@/api/cloud';
import { postSuperAgentHandoff, postTvCanvasAttachNodes } from '@/components/home/superAgentHandoff';
import { isArtifactPaneEmbed, isStudioEmbed } from '@/utils/studioEmbed';
import { navigateApp } from '@/router/navigation';
import { buildWorkspacePath } from '@/router/paths';
import { confirmCanvasLeave, isCanvasDraftChecking, previewDefaultNodeAspectRatio, useAppStore } from '@/store/useAppStore';
import { trackUiClick } from '@/tracking/tracert';
import { useElementViewed } from '@/tracking/useElementViewed';
import { getMaterialPresetPromptSnippet } from '@shared/material-presets';
import { OPENTV_ASSET_MIME, OPENTV_NODE_TYPE_MIME, OPENTV_PRESET_MIME } from '@/utils/canvasDrop';
import { isCrossStudioAsset } from '@shared/workspace-assets';
import { displayNodeLabel } from '@/utils/nodeVisuals';
import { canAutoAttach, useAgentCanvasBridge } from './useAgentCanvasBridge';
import {
  buildInPlaceMediaFillPatch,
  inferDraggedKindForHover,
  isCompatibleInPlaceDropNode,
  isInPlaceMediaKind,
  mergeCopiedAssetMetadata,
  setDraggedInternalAssetKind,
} from '@/utils/inPlaceNodeAssetFill';
import {
  consumeHostFocusRequest,
  diffRemoteFocusNodeIds,
  selectFocusTargetNodeIds,
  subscribeHostFocusRequests,
} from '@/utils/remoteCanvasFocus';
import { spawnLocalFilesToCanvas } from '@/utils/importFilesToCanvas';
import { LIBTV_NODE_MENU } from '../drawers/AddNodeDrawer';
import { requestAssetDrawerTab } from '../drawers/AssetLibraryDrawer';
import {
  createWheelClassifier,
  detectClientPlatform,
  normalizeWheelDeltas,
} from '@/utils/canvasInput';
import {
  isWorkflowSource,
  validateCanvasNodeMediaHealth,
  validateCanvasWorkflowInputs,
} from '@shared/node-validation';
import { CanvasBottomBar } from './CanvasBottomBar';
import { CanvasContextMenu, type CanvasContextMenuTarget } from './CanvasContextMenu';
import {
  CanvasInteractionContext,
  type ActiveConnectState,
  type PendingConnectState,
  type PortQuickAddPayload,
} from './CanvasInteractionContext';
import { CanvasScrollbars } from './CanvasScrollbars';
import { MediaLightbox } from './MediaLightbox';
import { MultiSelectBar } from './MultiSelectBar';
import { PortalContainer } from '@/productRoot';
import { canDeleteCanvasSelection, guardCanvasDeletion } from './canvasDeletion';
import { getScriptToAnchorViolation } from './canvasGuardrails';
import { useI18n } from '@/store/useI18n';
import { SaveSubgraphDialog } from './SaveSubgraphDialog';
import { RunReviewDialog } from './RunReviewDialog';
import { resolveUnsupportedMediaFallback, templateReferenceCount } from '@shared/account-models';
import { useNodeAvailabilityEvaluator } from './useMissingAccountModel';
import { useTemplateAutoLayout } from './useTemplateAutoLayout';
import { NodeParamDock } from './NodeParamDock';
import { QuickConnectMenu } from './QuickConnectMenu';
import { computeSpawnPickerPosition } from './quickConnectPosition';
import { SemanticEdge, type SemanticEdgeData } from './edges/SemanticEdge';
import { FlowingConnectionLine } from './edges/FlowingConnectionLine';
import { AudioNode } from './nodes/AudioNode';
import { DirectorNode } from './nodes/DirectorNode';
import { EditorNode } from './nodes/EditorNode';
import { ImageNode } from './nodes/ImageNode';
import { ScriptNode } from './nodes/ScriptNode';
import { Stage3DNode } from '@/components/canvas/nodes/Stage3DEntry';
import { TextNode } from './nodes/TextNode';
import { VideoNode } from './nodes/VideoNode';
import { LazyStyle } from '../common/LazyStyle';
import canvasEnhancementsCss from './canvas-enhancements.css?inline';
import dockSemanticsCss from './dock-semantics.css?inline';

const NODE_TYPES: NodeTypes = {
  text: TextNode,
  script: ScriptNode,
  image: ImageNode,
  video: VideoNode,
  director: DirectorNode,
  editor: EditorNode,
  audio: AudioNode,
  stage3d: Stage3DNode,
};

function finitePosition(
  pos: { x?: unknown; y?: unknown } | null | undefined,
): { x: number; y: number } {
  return {
    x: typeof pos?.x === 'number' && Number.isFinite(pos.x) ? pos.x : 0,
    y: typeof pos?.y === 'number' && Number.isFinite(pos.y) ? pos.y : 0,
  };
}

// Reserve room for the dock when centering a node or choosing the dock anchor.
function estimateDockHeight(type: NodeType) {
  switch (type) {
    case 'image':
    case 'video':
      return 224;
    case 'audio':
      return 240;
    case 'stage3d':
      return 124;
    case 'editor':
      return 84;
    default:
      return 184;
  }
}

const EDGE_TYPES: EdgeTypes = {
  semantic: SemanticEdge,
};

interface QuickConnectDraftLine {
  fromX: number;
  fromY: number;
  fromPosition: Position;
  toX: number;
  toY: number;
  toPosition: Position;
}

interface QuickConnectState {
  anchorNodeId: string;
  anchorType: NodeType;
  anchorLabel: string;
  anchorMode?: string;
  direction: 'downstream' | 'upstream';
  handleId: string | null;
  channel: PortChannel;
  origin: 'port-click' | 'drag-blank';
  anchorScreenX: number;
  anchorScreenY: number;
  dropFlowX?: number;
  dropFlowY?: number;
  draftLine?: QuickConnectDraftLine;
}

function oppositeHandlePosition(pos: Position): Position {
  switch (pos) {
    case Position.Right:
      return Position.Left;
    case Position.Left:
      return Position.Right;
    case Position.Bottom:
      return Position.Top;
    case Position.Top:
      return Position.Bottom;
    default:
      return Position.Left;
  }
}

function defaultDataForQuickOption(opt: UniversalQuickSpawnItem): Partial<CanvasNodeData> {
  const patch: Partial<CanvasNodeData> = {};
  if (opt.mode) {
    patch.mode = opt.mode;
    if (opt.mode === 'text-to-music') {
      patch.audioTrackKind = 'bgm';
    } else if (opt.mode === 'text-to-sfx') {
      patch.audioTrackKind = 'sfx';
    } else if (opt.mode === 'text-to-speech') {
      patch.audioTrackKind = 'voiceover';
    }
  }
  return patch;
}

function getPointerClientCoords(ev: MouseEvent | TouchEvent): { clientX: number; clientY: number } | null {
  if ('changedTouches' in ev && ev.changedTouches.length > 0) {
    return {
      clientX: ev.changedTouches[0].clientX,
      clientY: ev.changedTouches[0].clientY,
    };
  }
  if ('clientX' in ev) {
    return { clientX: ev.clientX, clientY: ev.clientY };
  }
  return null;
}

function isEditableTarget(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable);
}

const CanvasInner: React.FC = () => {
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const bootstrapped = useAppStore((s) => s.bootstrapped);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const checkingDraft = useAppStore(isCanvasDraftChecking);
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const models = useAppStore((s) => s.models);
  const providers = useAppStore((s) => s.providers);
  const accountStatus = useAppStore((s) => s.accountStatus);
  const modelsLoaded = useAppStore((s) => s.modelsLoaded);
  const modelsStatus = useAppStore((s) => s.modelsStatus);
  const modelWarnings = useAppStore((s) => s.modelWarnings);
  const canvas = useAppStore((s) => s.getActiveCanvas());
  const remoteCanvasSyncSeq = useAppStore((s) => s.remoteCanvasSyncSeq);
  const lastRemoteCanvasSyncKey = useAppStore((s) => s.lastRemoteCanvasSyncKey);
  const jobs = useAppStore((s) => s.jobs);
  const activeEntities = useAppStore((s) => s.getActiveProject()?.entities);
  const { canvasAudit } = useI18n();
  const canvasMediaHealth = useAppStore((s) =>
    activeProjectId && activeCanvasId
      ? s.canvasMediaHealth[`${activeProjectId}:${activeCanvasId}`]
      : undefined,
  );
  const selectedNodeIds = useAppStore((s) => s.selectedNodeIds);
  const selectedNodeId = useAppStore((s) => s.selectedNodeId);
  const selectedEdgeIds = useAppStore((s) => s.selectedEdgeIds);
  const clipboard = useAppStore((s) => s.clipboard);
  const minimapVisible = useAppStore((s) => s.minimapVisible);
  const canvasToolMode = useAppStore((s) => s.canvasToolMode);
  const canvasInputMode = useAppStore((s) => s.canvasInputMode);
  const canvasScrollbarMode = useAppStore((s) => s.canvasScrollbarMode);
  const setNodes = useAppStore((s) => s.setNodes);
  const setEdges = useAppStore((s) => s.setEdges);
  const addNode = useAppStore((s) => s.addNode);
  const updateNode = useAppStore((s) => s.updateNode);
  const refreshProjectAssets = useAppStore((s) => s.refreshProjectAssets);
  const deleteNode = useAppStore((s) => s.deleteNode);
  const deleteNodes = useAppStore((s) => s.deleteNodes);
  const deleteEdges = useAppStore((s) => s.deleteEdges);
  const deleteElements = useAppStore((s) => s.deleteElements);
  const duplicateNode = useAppStore((s) => s.duplicateNode);
  const duplicateSelectedNodes = useAppStore((s) => s.duplicateSelectedNodes);
  const copySelectedNodes = useAppStore((s) => s.copySelectedNodes);
  const pasteClipboardNodes = useAppStore((s) => s.pasteClipboardNodes);
  const alignSelectedNodes = useAppStore((s) => s.alignSelectedNodes);
  const branchNode = useAppStore((s) => s.branchNode);
  const connectNodes = useAppStore((s) => s.connectNodes);
  const selectNode = useAppStore((s) => s.selectNode);
  const setSelectedNodeIds = useAppStore((s) => s.setSelectedNodeIds);
  const focusNodeId = useAppStore((s) => s.focusNodeId);
  const requestFocusNode = useAppStore((s) => s.requestFocusNode);
  const workflowErrors = useAppStore((s) => s.workflowErrors);
  const locateWorkflowError = useAppStore((s) => s.locateWorkflowError);
  const dismissWorkflowErrors = useAppStore((s) => s.dismissWorkflowErrors);
  const noticeRef = useRef<HTMLDivElement>(null);
  const setSelectedEdgeIds = useAppStore((s) => s.setSelectedEdgeIds);
  const pushHistorySnapshot = useAppStore((s) => s.pushHistorySnapshot);
  const runNode = useAppStore((s) => s.runNode);
  const runWorkflow = useAppStore((s) => s.runWorkflow);
  const runStaleNodes = useAppStore((s) => s.runStaleNodes);
  const runFromNode = useAppStore((s) => s.runFromNode);
  const openVideoEditor = useAppStore((s) => s.openVideoEditor);
  const pushToast = useAppStore((s) => s.pushToast);

  const [layoutUndoSnapshot, setLayoutUndoSnapshot] = useState<{
    key: string;
    positions: Record<string, { x: number; y: number }>;
  } | null>(null);
  const activeCanvasKey = activeProjectId && activeCanvasId ? `${activeProjectId}:${activeCanvasId}` : '';

  useEffect(() => {
    setLayoutUndoSnapshot((prev) => (prev && prev.key === activeCanvasKey ? prev : null));
  }, [activeCanvasKey]);

  const reactFlow = useReactFlow();
  const nodesInitialized = useNodesInitialized();
  const viewport = useViewport();
  const stageRef = useRef<HTMLDivElement>(null);
  // Mounted products place the viewport and portal container under one private root.
  const productRoot = React.use(PortalContainer)?.parentElement;
  useEffect(() => guardCanvasDeletion(stageRef.current, useAppStore.getState, productRoot), [productRoot]);
  const spawnPickerRef = useRef<HTMLDivElement>(null);
  const spawnSearchInputRef = useRef<HTMLInputElement>(null);
  const spawnUploadInputRef = useRef<HTMLInputElement>(null);
  const pendingUploadOriginRef = useRef<{ x: number; y: number } | null>(null);
  const lastPaneClickRef = useRef<number>(0);
  const measuredRef = useRef<Record<string, { width?: number; height?: number }>>({});
  const dragOriginRef = useRef<{
    snapshot: { nodes: CanvasNode[]; edges: CanvasEdge[] };
    positions: Map<string, { x: number; y: number }>;
  } | null>(null);
  const clientPlatform = useMemo(() => detectClientPlatform(), []);
  const classifyWheel = useMemo(() => createWheelClassifier(), []);

  const dragDepthRef = useRef(0);
  const [isDragOver, setIsDragOver] = useState(false);
  const [dropTargetNodeId, setDropTargetNodeId] = useState<string | null>(null);
  const lastManualViewportAtRef = useRef<number>(0);
  const markManualViewport = useCallback(() => {
    lastManualViewportAtRef.current = Date.now();
  }, []);
  const [spacePanning, setSpacePanning] = useState(false);
  const activeTool = spacePanning ? 'pan' : canvasToolMode;
  const [dimsTick, setDimsTick] = useState(0);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0, barTop: 0 });
  const [activeConnect, setActiveConnect] = useState<ActiveConnectState | null>(null);
  const [quickConnect, setQuickConnect] = useState<QuickConnectState | null>(null);
  const [recentEdgeIds, setRecentEdgeIds] = useState<Set<string>>(() => new Set());
  const prevEdgeIdsRef = useRef<Set<string> | null>(null);
  const recentEdgeTimersRef = useRef<Map<string, number>>(new Map());
  const [contextMenu, setContextMenu] = useState<CanvasContextMenuTarget | null>(null);
  const [spawnPicker, setSpawnPicker] = useState<{
    anchorScreenX: number;
    anchorScreenY: number;
    flowX: number;
    flowY: number;
  } | null>(null);
  const [spawnQuery, setSpawnQuery] = useState('');

  const dismissCanvasMenus = useCallback(() => {
    setQuickConnect(null);
    setSpawnPicker(null);
    setContextMenu(null);
  }, []);

  useEffect(() => {
    if (!spawnPicker) {
      setSpawnQuery('');
      return;
    }
    setSpawnQuery('');
    const frame = window.requestAnimationFrame(() => {
      spawnSearchInputRef.current?.focus();
    });
    const handleMouseDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (spawnPickerRef.current && target && !spawnPickerRef.current.contains(target)) {
        setSpawnPicker(null);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        setSpawnPicker(null);
      }
    };
    window.addEventListener('mousedown', handleMouseDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('mousedown', handleMouseDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [spawnPicker]);

  const filteredSpawnNodes = useMemo(() => {
    const q = spawnQuery.trim().toLowerCase();
    if (!q) return LIBTV_NODE_MENU;
    return LIBTV_NODE_MENU.filter(
      (item) =>
        item.labelZh.toLowerCase().includes(q) ||
        item.labelEn.toLowerCase().includes(q) ||
        item.descZh.toLowerCase().includes(q) ||
        item.descEn.toLowerCase().includes(q) ||
        item.type.toLowerCase().includes(q),
    );
  }, [spawnQuery]);

  const handleSpawnUploadChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files ? Array.from(e.target.files) : [];
      e.target.value = '';
      if (files.length === 0 || !activeProjectId || !activeCanvasId) return;
      const flowOrigin = pendingUploadOriginRef.current ?? { x: 300, y: 210 };
      pendingUploadOriginRef.current = null;
      try {
        const { createdCount } = await spawnLocalFilesToCanvas({
          projectId: activeProjectId,
          canvasId: activeCanvasId,
          files,
          flowOrigin,
          isZh: locale === 'zh-CN',
        });
        if (createdCount > 0) {
          pushToast(
            locale === 'zh-CN'
              ? `已导入 ${createdCount} 个文件为画布节点`
              : `Imported ${createdCount} file(s) as canvas nodes`,
            'success',
          );
        }
      } catch (err) {
        pushToast(
          err instanceof Error
            ? err.message
            : locale === 'zh-CN'
              ? '上传文件失败'
              : 'Failed to upload files',
          'error',
        );
      }
    },
    [activeProjectId, activeCanvasId, locale, pushToast],
  );

  const isZh = locale === 'zh-CN';
  const agentBridge = useAgentCanvasBridge(canvas, t.agentCanvas.attachFailed);

  const canvasNodes = canvas?.nodes ?? [];
  const evaluateNodeAvailability = useNodeAvailabilityEvaluator(true);
  const canvasEdges = canvas?.edges ?? [];

  useElementViewed(
    Boolean(canvas && canvasNodes.length === 0),
    canvas && canvasNodes.length === 0 ? `empty_canvas:${canvas.projectId}:${canvas.id}` : null,
    'canvas_empty_state',
    'guide_cards',
    activeProjectId ? { work_id: activeProjectId } : undefined,
  );

  // Rebind unsupported template models without changing the authored graph.
  const autoReboundRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (
      !bootstrapped ||
      accountStatus === null ||
      providers.length === 0 ||
      !activeProjectId ||
      !activeCanvasId ||
      !modelsLoaded ||
      modelsStatus === 'loading' ||
      modelsStatus === 'error'
    ) {
      return;
    }
    if (!canvas || useAppStore.getState().getActiveCanvas() !== canvas) return;
    const signedIn = Boolean(accountStatus.signedIn);
    let changed = false;
    const nodes = canvas.nodes.map(node => {
      if (node.type !== 'image' && node.type !== 'video' && node.type !== 'audio') return node;
      if (modelWarnings.some(w => (w.code === 'media_catalog_failed' || w.code === 'provider_catalog_failed') &&
          (!w.modality || w.modality === node.type))) return node;
      const modelId = node.data.model?.trim();
      if (!modelId) return node;
      const key = `${activeProjectId}:${activeCanvasId}:${node.id}:${modelId}:${signedIn ? 'in' : 'out'}`;
      if (autoReboundRef.current.has(key)) return node;
      const patch = resolveUnsupportedMediaFallback(node.type, node.data, {
        models, providers, signedIn, referenceCount: templateReferenceCount(canvas, node),
      });
      if (!patch) return node;
      autoReboundRef.current.add(key);
      changed = true;
      return { ...node, data: { ...node.data, ...patch } };
    });
    if (changed) setNodes(nodes);
  }, [bootstrapped, accountStatus, activeProjectId, activeCanvasId, canvas, models, providers, modelsLoaded, modelsStatus, modelWarnings, setNodes]);

  const schedule = useScopedTimeout();

  const centerOnNode = useCallback(
    (target: CanvasNode, opts?: { duration?: number }) => {
      const measured = measuredRef.current[target.id];
      const fallback = getDefaultNodeDimensions(target.type, target.data?.aspectRatio);
      const nodeW = measured?.width ?? fallback.width;
      const nodeH = measured?.height ?? fallback.height;
      const targetPos = finitePosition(target.position);
      const dockTotalH = estimateDockHeight(target.type) + 18;
      const notice = noticeRef.current;
      const topPad = notice ? notice.offsetTop + notice.offsetHeight + 84 : 76;
      const bottomPad = 60;

      const rect = stageRef.current?.getBoundingClientRect();
      const stageW = stageSize.w || rect?.width || 1000;
      const stageH = stageSize.h || rect?.height || 700;
      const availW = Math.max(240, stageW - 96);
      const availNodeH = Math.max(140, stageH - topPad - bottomPad - dockTotalH);
      const fitW = availW / Math.max(nodeW, 640);
      const fitH = availNodeH / Math.max(nodeH, 160);
      const targetZoom = Math.max(0.46, Math.min(1.12, fitW, fitH));
      const dockShiftY = (dockTotalH + bottomPad - topPad) / (2 * targetZoom);

      void reactFlow.setCenter(
        targetPos.x + nodeW / 2,
        targetPos.y + nodeH / 2 + dockShiftY,
        {
          zoom: targetZoom,
          duration: opts?.duration ?? 280,
        },
      );
    },
    [reactFlow, stageSize.h, stageSize.w],
  );

  const [saveSubgraphOpen, setSaveSubgraphOpen] = useState(false);

  const selectedInternalEdgeCount = useMemo(() => {
    if (selectedNodeIds.length < 2) return 0;
    const idSet = new Set(selectedNodeIds);
    return canvasEdges.filter((e) => idSet.has(e.source) && idSet.has(e.target)).length;
  }, [canvasEdges, selectedNodeIds]);

  const insertTemplateSubgraphAtCenter = useCallback(
    async (templateId: string) => {
      const rect = stageRef.current?.getBoundingClientRect();
      let anchor: { x: number; y: number } | undefined;
      if (rect && rect.width > 0 && rect.height > 0) {
        const center = reactFlow.screenToFlowPosition({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        });
        anchor = { x: Math.round(center.x - 160), y: Math.round(center.y - 110) };
      }
      const inserted = await useAppStore.getState().insertTemplateSubgraph(templateId, anchor);
      if (inserted.length > 0) {
        centerOnNode(inserted[0], { duration: 280 });
      }
    },
    [centerOnNode, reactFlow],
  );

  const spawnNodeAtCenter = useCallback(
    (nodeType: NodeType) => {
      const ar = previewDefaultNodeAspectRatio(nodeType);
      const dim = getDefaultNodeDimensions(nodeType, ar);
      const rect = stageRef.current?.getBoundingClientRect();
      const hasDock = nodeType !== 'stage3d';
      const dockShiftY =
        nodeType === 'image' || nodeType === 'video' ? 148 : hasDock ? 104 : 0;

      let pos = { x: 240, y: 120 };
      if (rect && rect.width > 0 && rect.height > 0) {
        const center = reactFlow.screenToFlowPosition({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        });
        pos = {
          x: Math.round(center.x - dim.width / 2),
          y: Math.round(center.y - dim.height / 2 - dockShiftY),
        };
      }
      const existingNodes = useAppStore.getState().getActiveCanvas()?.nodes ?? [];
      pos = computeNonOverlappingPosition(
        existingNodes,
        pos,
        nodeType,
        measuredRef.current,
        ar,
      );
      const created = addNode(nodeType, { position: pos });
      if (created) {
        schedule(() => centerOnNode(created, { duration: 260 }), 40);
      }
      return created;
    },
    [addNode, centerOnNode, reactFlow, schedule],
  );

  useEffect(() => {
    if (!focusNodeId) return;
    const target = canvasNodes.find((n) => n.id === focusNodeId);
    if (target) {
      selectNode(focusNodeId);
      if (selectedNodeId !== focusNodeId || selectedNodeIds.length !== 1) return;
      centerOnNode(target, { duration: 300 });
    }
    requestFocusNode(null);
  }, [focusNodeId, canvasNodes, selectNode, selectedNodeId, selectedNodeIds.length, centerOnNode, requestFocusNode]);

  const nodesById = useMemo(
    () => new Map(canvasNodes.map((n) => [n.id, n])),
    [canvasNodes],
  );
  const issue = workflowErrors?.issues[workflowErrors.index];
  const invalidNode = issue && nodesById.get(issue.nodeId);

  const measureNotice = useCallback((notice: HTMLDivElement | null) => {
    noticeRef.current = notice;
    const stage = stageRef.current ?? notice?.parentElement;
    const app = notice?.closest<HTMLElement>('.otv-app');
    if (!notice || !stage || !app) return;
    const update = () => {
      const bottom = notice.getBoundingClientRect().bottom - app.getBoundingClientRect().top;
      app.style.setProperty('--otv-workflow-bottom', `${bottom}px`);
    };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(notice);
    observer?.observe(stage);
    return () => {
      noticeRef.current = null;
      observer?.disconnect();
      app.style.removeProperty('--otv-workflow-bottom');
    };
  }, []);

  const staleIds = useMemo(() => getStaleNodeIds(canvasNodes), [canvasNodes]);

  const workflowDisabledReasonFor = useCallback(
    (targetIds?: string[]): string | undefined => {
      const nodes = canvas?.nodes ?? [];
      const targets = targetIds?.length
        ? nodes.filter((n) => targetIds.includes(n.id))
        : nodes;
      for (const target of targets) {
        if (canvas && isWorkflowSource(canvas, target)) continue;
        const availability = evaluateNodeAvailability(target);
        if (!availability.ready) return `${target.data.label || target.id} · ${availability.reason}`;
      }
      if (canvas && canvasMediaHealth && Object.keys(canvasMediaHealth).length > 0 && targets.length > 0) {
        const wfIssue = validateCanvasWorkflowInputs(
          canvas,
          targetIds,
          locale,
          activeEntities,
          undefined,
          canvasMediaHealth,
        );
        if (wfIssue?.code.startsWith('media_input_')) return wfIssue.message;
      }
      return undefined;
    },
    [evaluateNodeAvailability, canvas, canvasMediaHealth, locale, activeEntities],
  );
  const selectedRunDisabledReason = useMemo(
    () => workflowDisabledReasonFor(selectedNodeIds),
    [selectedNodeIds, workflowDisabledReasonFor],
  );

  const rfNodes: Node<CanvasNodeData>[] = useMemo(
    () =>
      canvasNodes.map((n) => ({
        id: n.id,
        type: n.type in NODE_TYPES ? n.type : 'text',
        position: finitePosition(n.position),
        data: (n.data && typeof n.data === 'object' ? n.data : {}) as CanvasNodeData,
        selected: selectedNodeIds.includes(n.id),
        measured: measuredRef.current[n.id],
        ...(dropTargetNodeId === n.id ? { className: 'otv-drop-target-node' } : {}),
      })),
    [canvasNodes, selectedNodeIds, dimsTick, dropTargetNodeId],
  );

  const runningIds = useMemo(
    () =>
      new Set(
        canvasNodes
          .filter((n) => n.data.status === 'running' || n.data.status === 'queued')
          .map((n) => n.id),
      ),
    [canvasNodes],
  );

  const handleDeleteSingleEdge = useCallback(
    (edgeId: string) => {
      deleteEdges([edgeId]);
    },
    [deleteEdges],
  );

  const registeredHandleSignature = useStore((s) => {
    const parts: string[] = [];
    for (const [id, node] of s.nodeLookup) {
      const sIds = node.internals.handleBounds?.source?.map((h) => h.id ?? '').join(',') ?? '';
      const tIds = node.internals.handleBounds?.target?.map((h) => h.id ?? '').join(',') ?? '';
      parts.push(`${id}:${sIds}>${tIds}`);
    }
    return parts.join('|');
  });

  useEffect(() => {
    const timers = recentEdgeTimersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    const currentIds = new Set(canvasEdges.map((e) => e.id));
    if (prevEdgeIdsRef.current === null) {
      prevEdgeIdsRef.current = currentIds;
      return;
    }
    const addedIds: string[] = [];
    for (const id of currentIds) {
      if (!prevEdgeIdsRef.current.has(id)) {
        addedIds.push(id);
      }
    }
    prevEdgeIdsRef.current = currentIds;
    if (addedIds.length === 0) return;

    setRecentEdgeIds((prev) => {
      const next = new Set(prev);
      for (const id of addedIds) next.add(id);
      return next;
    });
    for (const id of addedIds) {
      const existingTimer = recentEdgeTimersRef.current.get(id);
      if (existingTimer) window.clearTimeout(existingTimer);
      const timerId = window.setTimeout(() => {
        recentEdgeTimersRef.current.delete(id);
        setRecentEdgeIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, 2400);
      recentEdgeTimersRef.current.set(id, timerId);
    }
  }, [canvasEdges]);

  const rfEdges: Edge<SemanticEdgeData>[] = useMemo(() => {
    void registeredHandleSignature;
    const result: Edge<SemanticEdgeData>[] = [];
    for (const e of canvasEdges) {
      const srcNode = nodesById.get(e.source);
      const tgtNode = nodesById.get(e.target);

      // Avoid React Flow #008 on the pre-layout frame before handles mount
      const srcBounds = reactFlow.getInternalNode(e.source)?.internals.handleBounds?.source;
      if (srcBounds && srcBounds.length > 0 && !srcBounds.some((h) => h.id === 'out')) {
        continue;
      }
      const tgtBounds = reactFlow.getInternalNode(e.target)?.internals.handleBounds?.target;
      if (tgtBounds && tgtBounds.length > 0 && !tgtBounds.some((h) => h.id === 'in')) {
        continue;
      }

      const badge = getEdgeSemanticBadge(e, nodesById, isZh);
      const anchorViolation = getScriptToAnchorViolation(srcNode, tgtNode, canvas, activeEntities);
      const isSelected = selectedEdgeIds.includes(e.id);
      const isAnimated = Boolean(e.animated) || runningIds.has(e.source) || runningIds.has(e.target);
      const isFlowing =
        isAnimated ||
        isSelected ||
        selectedNodeIds.includes(e.source) ||
        selectedNodeIds.includes(e.target) ||
        recentEdgeIds.has(e.id);
      const edgeLabelText = anchorViolation
        ? canvasAudit.pollutedEdgeLabel
        : (e.label ?? badge.label);
      result.push({
        id: e.id,
        type: 'semantic',
        source: e.source,
        target: e.target,
        sourceHandle: srcNode ? 'out' : e.sourceHandle ?? undefined,
        targetHandle: tgtNode ? 'in' : e.targetHandle ?? undefined,
        selected: isSelected,
        animated: isAnimated,
        label: e.label,
        data: {
          channel: badge.channel,
          semanticLabel: e.label ?? badge.label,
          flowing: isFlowing,
          ...(anchorViolation
            ? {
                warningTone: 'danger' as const,
                warningLabel: canvasAudit.pollutedEdgeLabel,
                warningTooltip: canvasAudit.pollutedEdgeTooltip,
              }
            : {}),
          disconnectLabel: edgeLabelText
            ? canvasAudit.disconnectEdgeAria(edgeLabelText)
            : canvasAudit.disconnectEdgeFallbackAria,
          onDelete: handleDeleteSingleEdge,
        },
      });
    }
    return result;
  }, [
    canvas,
    activeEntities,
    canvasAudit,
    canvasEdges,
    nodesById,
    isZh,
    selectedEdgeIds,
    selectedNodeIds,
    recentEdgeIds,
    runningIds,
    handleDeleteSingleEdge,
    registeredHandleSignature,
    reactFlow,
  ]);

  const handleNodesChange = useCallback(
    (changes: NodeChange<Node<CanvasNodeData>>[]) => {
      let dimsChanged = false;
      for (const c of changes) {
        if (c.type === 'dimensions' && c.dimensions) {
          const prev = measuredRef.current[c.id];
          if (
            !prev ||
            Math.abs((prev.width ?? 0) - c.dimensions.width) > 1 ||
            Math.abs((prev.height ?? 0) - c.dimensions.height) > 1
          ) {
            measuredRef.current[c.id] = c.dimensions;
            dimsChanged = true;
          }
        }
      }
      if (dimsChanged) {
        setDimsTick((t) => t + 1);
      }

      const selectChanges = changes.filter(
        (c): c is Extract<NodeChange<Node<CanvasNodeData>>, { type: 'select' }> => c.type === 'select',
      );
      if (selectChanges.length > 0) {
        const validIds = new Set(canvasNodes.map((n) => n.id));
        const nextSelected = new Set(
          useAppStore.getState().selectedNodeIds.filter((id) => validIds.has(id)),
        );
        for (const c of selectChanges) {
          if (c.selected && validIds.has(c.id)) nextSelected.add(c.id);
          else nextSelected.delete(c.id);
        }
        setSelectedNodeIds(Array.from(nextSelected));
      }

      // Removals are handled atomically via ReactFlow onDelete -> deleteElements
      // so deleting connected nodes records a single Undo snapshot instead of two.
      const structuralChanges = changes.filter(
        (c) => c.type === 'position' || c.type === 'add' || c.type === 'replace',
      );
      if (structuralChanges.length === 0) return;

      // A worker refresh or another edit can land between render and drag
      // delivery. Apply the delta to the live graph, never to a rendered list.
      const live = useAppStore.getState().getActiveCanvas();
      if (!live || live.id !== canvas?.id || live.projectId !== canvas.projectId) return;
      const nextRf = applyNodeChanges<Node<CanvasNodeData>>(structuralChanges, live.nodes);
      const shouldPersist = structuralChanges.some(
        (c) =>
          (c.type === 'position' && c.dragging === false) ||
          c.type === 'add' ||
          c.type === 'replace',
      );
      const mapped: CanvasNode[] = nextRf.map((n) => ({
        id: n.id,
        type: (n.type as NodeType) ?? 'text',
        position: n.position,
        data: n.data,
      }));
      setNodes(mapped, shouldPersist);
    },
    [canvas, canvasNodes, setNodes, setSelectedNodeIds],
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const selectChanges = changes.filter(
        (c): c is Extract<EdgeChange, { type: 'select' }> => c.type === 'select',
      );
      if (selectChanges.length > 0) {
        const validEdgeIds = new Set(canvasEdges.map((e) => e.id));
        const nextSelected = new Set(
          useAppStore.getState().selectedEdgeIds.filter((id) => validEdgeIds.has(id)),
        );
        for (const c of selectChanges) {
          if (c.selected && validEdgeIds.has(c.id)) nextSelected.add(c.id);
          else nextSelected.delete(c.id);
        }
        setSelectedEdgeIds(Array.from(nextSelected));
      }

      const otherChanges = changes.filter((c) => c.type !== 'select' && c.type !== 'remove');
      if (otherChanges.length === 0) return;
      if (useAppStore.getState().getActiveCanvas()?.edges !== canvasEdges) return;
      const existingById = new Map(canvasEdges.map((e) => [e.id, e]));
      const nextRf = applyEdgeChanges(otherChanges, rfEdges);
      const mapped: CanvasEdge[] = nextRf.map((e) => {
        const prevEdge = existingById.get(e.id);
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          sourceHandle: prevEdge ? prevEdge.sourceHandle : e.sourceHandle ?? null,
          targetHandle: prevEdge ? prevEdge.targetHandle : e.targetHandle ?? null,
          animated: e.animated,
          label: 'label' in e && typeof e.label === 'string' ? e.label : undefined,
        };
      });
      setEdges(mapped, true, true);
    },
    [canvasEdges, rfEdges, setEdges, setSelectedEdgeIds],
  );

  const handleElementsDelete = useCallback(
    ({ nodes, edges }: { nodes: Node[]; edges: Edge[] }) => {
      deleteElements(
        nodes.map((n) => n.id),
        edges.map((e) => e.id),
      );
    },
    [deleteElements],
  );

  const handleIsValidConnection = useCallback<IsValidConnection>(
    (connection) => {
      if (!connection.source || !connection.target || connection.source === connection.target) {
        return false;
      }
      const src = nodesById.get(connection.source);
      const tgt = nodesById.get(connection.target);
      if (!src || !tgt) return false;
      if (getScriptToAnchorViolation(src, tgt, canvas, activeEntities)) {
        return false;
      }
      return canNodesConnect(src.type, tgt.type, canvasPortMode(tgt));
    },
    [nodesById, canvas, activeEntities],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (connection.source && connection.target) {
        const srcHandle =
          connection.sourceHandle && connection.sourceHandle !== 'out'
            ? connection.sourceHandle
            : undefined;
        const tgtHandle =
          connection.targetHandle && connection.targetHandle !== 'in'
            ? connection.targetHandle
            : undefined;
        connectNodes(connection.source, connection.target, srcHandle, tgtHandle);
      }
    },
    [connectNodes],
  );

  const handleConnectStart = useCallback(
    (_event: MouseEvent | TouchEvent, params: OnConnectStartParams) => {
      setQuickConnect(null);
      setContextMenu(null);
      setSpawnPicker(null);
      if (!params.nodeId || !params.handleType) return;
      const anchor = nodesById.get(params.nodeId);
      if (!anchor) return;
      const ports =
        params.handleType === 'source'
          ? getNodeOutputPorts(anchor.type)
          : getNodeInputPorts(anchor.type, canvasPortMode(anchor));
      const semanticHandle =
        params.handleId && params.handleId !== 'out' && params.handleId !== 'in'
          ? params.handleId
          : null;
      const matched = (semanticHandle ? ports.find((p) => p.id === semanticHandle) : undefined) ?? ports[0];
      if (!matched) return;
      setActiveConnect({
        nodeId: anchor.id,
        nodeType: anchor.type,
        nodeMode: canvasPortMode(anchor),
        handleId: semanticHandle,
        handleType: params.handleType,
        channel: matched.channel,
      });
    },
    [nodesById],
  );

  const handleConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, connectionState: FinalConnectionState) => {
      setActiveConnect(null);
      if (connectionState.isValid || !connectionState.fromNode || !stageRef.current) {
        return;
      }
      const targetEl = event.target as HTMLElement | null;
      if (!targetEl || !stageRef.current.contains(targetEl)) {
        return;
      }
      const rawFromHandleId = connectionState.fromHandle?.id ?? null;
      const semanticFromHandleId =
        rawFromHandleId && rawFromHandleId !== 'out' && rawFromHandleId !== 'in'
          ? rawFromHandleId
          : undefined;
      const dropNodeEl = targetEl.closest('.react-flow__node') as HTMLElement | null;
      const droppedOnHandle = Boolean(targetEl.closest('.react-flow__handle'));
      if (dropNodeEl) {
        const dropNodeId = dropNodeEl.getAttribute('data-id');
        if (dropNodeId && dropNodeId !== connectionState.fromNode.id) {
          const fromIsTarget = connectionState.fromHandle?.type === 'target';
          const srcId = fromIsTarget ? dropNodeId : connectionState.fromNode.id;
          const tgtId = fromIsTarget ? connectionState.fromNode.id : dropNodeId;
          const srcNode = nodesById.get(srcId);
          const tgtNode = nodesById.get(tgtId);
          const isAnchorViolation = Boolean(
            getScriptToAnchorViolation(srcNode, tgtNode, canvas, activeEntities),
          );
          if (!droppedOnHandle || isAnchorViolation) {
            if (fromIsTarget) {
              connectNodes(dropNodeId, connectionState.fromNode.id, undefined, semanticFromHandleId);
            } else {
              connectNodes(connectionState.fromNode.id, dropNodeId, semanticFromHandleId, undefined);
            }
            return;
          }
        }
      }
      if (
        targetEl.closest('.react-flow__node') ||
        targetEl.closest('.react-flow__handle') ||
        targetEl.closest('.otv-param-dock-wrap') ||
        targetEl.closest('.otv-canvas-bottom-bar')
      ) {
        return;
      }
      const coords = getPointerClientCoords(event);
      if (!coords) return;

      const anchor = nodesById.get(connectionState.fromNode.id);
      if (!anchor) return;

      const rect = stageRef.current.getBoundingClientRect();
      const flowPos = reactFlow.screenToFlowPosition({
        x: coords.clientX,
        y: coords.clientY,
      });
      const direction: 'downstream' | 'upstream' =
        connectionState.fromHandle?.type === 'target' ? 'upstream' : 'downstream';
      const anchorMode = canvasPortMode(anchor);
      const handleId = semanticFromHandleId ?? null;
      const ports =
        direction === 'downstream'
          ? getNodeOutputPorts(anchor.type)
          : getNodeInputPorts(anchor.type, anchorMode);
      const matchedPort = (handleId ? ports.find((p) => p.id === handleId) : undefined) ?? ports[0];
      const channel: PortChannel = matchedPort?.channel ?? 'text';
      const fromPosition =
        connectionState.fromPosition ?? (direction === 'downstream' ? Position.Right : Position.Left);
      const fromPosAbsX = connectionState.fromNode.internals?.positionAbsolute?.x;
      const fromNodeW =
        connectionState.fromNode.measured?.width ?? connectionState.fromNode.width;
      const draftFromX =
        connectionState.from && Number.isFinite(connectionState.from.x)
          ? fromPosition === Position.Right
            ? typeof fromPosAbsX === 'number' && typeof fromNodeW === 'number' && fromNodeW > 0
              ? fromPosAbsX + fromNodeW
              : connectionState.from.x - 13
            : fromPosition === Position.Left
              ? typeof fromPosAbsX === 'number'
                ? fromPosAbsX
                : connectionState.from.x + 13
              : connectionState.from.x
          : 0;
      const draftLine: QuickConnectDraftLine | undefined =
        connectionState.from &&
        Number.isFinite(connectionState.from.x) &&
        Number.isFinite(connectionState.from.y)
          ? {
              fromX: draftFromX,
              fromY: connectionState.from.y,
              fromPosition,
              toX: flowPos.x,
              toY: flowPos.y,
              toPosition: oppositeHandlePosition(fromPosition),
            }
          : undefined;

      setQuickConnect({
        anchorNodeId: anchor.id,
        anchorType: anchor.type,
        anchorLabel: displayNodeLabel(anchor.data),
        anchorMode: canvasPortMode(anchor),
        direction,
        handleId,
        channel,
        origin: 'drag-blank',
        anchorScreenX: coords.clientX - rect.left,
        anchorScreenY: coords.clientY - rect.top,
        dropFlowX: flowPos.x,
        dropFlowY: flowPos.y,
        draftLine,
      });
    },
    [nodesById, reactFlow, connectNodes, canvas, activeEntities],
  );

  const handlePortQuickAdd = useCallback(
    (payload: PortQuickAddPayload) => {
      if (!stageRef.current) return;
      const anchor = nodesById.get(payload.nodeId);
      if (!anchor) return;
      if (isNodeAssetUploading(anchor)) {
        pushToast(
          isZh
            ? '请等待素材上传完成后再创建下游节点'
            : 'Please wait for asset upload to finish first',
          'warning',
        );
        return;
      }
      const rect = stageRef.current.getBoundingClientRect();

      const semanticHandleId =
        payload.handleId && payload.handleId !== 'out' && payload.handleId !== 'in'
          ? payload.handleId
          : null;
      const ports =
        payload.direction === 'downstream'
          ? getNodeOutputPorts(payload.nodeType)
          : getNodeInputPorts(payload.nodeType, payload.nodeMode);
      const matchedPort =
        (semanticHandleId ? ports.find((p) => p.id === semanticHandleId) : undefined) ?? ports[0];
      const channel: PortChannel = matchedPort?.channel ?? 'text';

      setSpawnPicker(null);
      setContextMenu(null);
      setQuickConnect((prev) => {
        if (
          prev &&
          prev.origin === 'port-click' &&
          prev.anchorNodeId === anchor.id &&
          prev.direction === payload.direction &&
          prev.handleId === semanticHandleId
        ) {
          return null;
        }
        return {
          anchorNodeId: anchor.id,
          anchorType: payload.nodeType,
          anchorLabel: payload.nodeLabel,
          anchorMode: payload.nodeMode,
          direction: payload.direction,
          handleId: semanticHandleId,
          channel,
          origin: 'port-click',
          anchorScreenX: payload.clientX - rect.left,
          anchorScreenY: payload.clientY - rect.top,
        };
      });
    },
    [nodesById, isZh, pushToast],
  );

  const handleQuickConnectSelect = useCallback(
    (opt: UniversalQuickSpawnItem) => {
      if (!quickConnect || opt.disabled) return;
      const dataPatch = defaultDataForQuickOption(opt);
      const targetAspectRatio =
        dataPatch.aspectRatio ?? previewDefaultNodeAspectRatio(opt.nodeType, opt.mode);
      const anchor = nodesById.get(quickConnect.anchorNodeId);
      const position =
        quickConnect.origin === 'port-click' && anchor
          ? computeQuickSpawnPosition(
              canvasNodes,
              anchor,
              quickConnect.direction,
              opt.nodeType,
              measuredRef.current,
              targetAspectRatio,
            )
          : {
              x: Math.round(
                quickConnect.direction === 'upstream'
                  ? (quickConnect.dropFlowX ?? 0) -
                      getDefaultNodeDimensions(opt.nodeType, targetAspectRatio).width
                  : (quickConnect.dropFlowX ?? 0),
              ),
              y: Math.round((quickConnect.dropFlowY ?? 0) - 70),
            };

      const safeAnchorHandle =
        quickConnect.handleId && quickConnect.handleId !== 'out' && quickConnect.handleId !== 'in'
          ? quickConnect.handleId
          : undefined;

      if (quickConnect.direction === 'downstream') {
        addNode(opt.nodeType, {
          position,
          data: dataPatch,
          connectFromId: quickConnect.anchorNodeId,
          sourceHandle: opt.sourceHandle ?? safeAnchorHandle,
          targetHandle: opt.targetHandle,
        });
      } else {
        addNode(opt.nodeType, {
          position,
          data: dataPatch,
          connectToId: quickConnect.anchorNodeId,
          sourceHandle: opt.sourceHandle,
          targetHandle: opt.targetHandle ?? safeAnchorHandle,
        });
      }
      const pid = useAppStore.getState().activeProjectId;
      trackUiClick('canvas_create', 'add_node', {
        option_value: opt.nodeType,
        trigger: 'quick_connect',
        ...(pid ? { work_id: pid } : {}),
      });
      setQuickConnect(null);
    },
    [quickConnect, nodesById, canvasNodes, addNode],
  );

  const handleNodeDragStart = useCallback(() => {
    const active = useAppStore.getState().getActiveCanvas();
    if (!active) return;
    dragOriginRef.current = {
      snapshot: structuredClone({ nodes: active.nodes, edges: active.edges }),
      positions: new Map(active.nodes.map((n) => [n.id, finitePosition(n.position)])),
    };
  }, []);

  const handleNodeDragStop = useCallback(() => {
    const origin = dragOriginRef.current;
    dragOriginRef.current = null;
    if (!origin) return;
    const active = useAppStore.getState().getActiveCanvas();
    if (!active) return;
    const moved = active.nodes.some((n) => {
      const prev = origin.positions.get(n.id);
      if (!prev) return false;
      const pos = finitePosition(n.position);
      return Math.hypot(pos.x - prev.x, pos.y - prev.y) > 1;
    });
    if (moved) {
      pushHistorySnapshot(origin.snapshot);
    }
  }, [pushHistorySnapshot]);

  const handleAutoLayout = useCallback(() => {
    if (!canvasNodes.length || useAppStore.getState().getActiveCanvas()?.nodes !== canvasNodes) return;
    const beforePositions: Record<string, { x: number; y: number }> = {};
    for (const node of canvasNodes) {
      beforePositions[node.id] = finitePosition(node.position);
    }
    const laidOut = computeCompactAutoLayout(canvasNodes, canvasEdges, measuredRef.current);
    const moved = laidOut.some((node) => {
      const prev = beforePositions[node.id];
      if (!prev) return false;
      const next = finitePosition(node.position);
      return Math.hypot(next.x - prev.x, next.y - prev.y) > 1;
    });
    setNodes(laidOut, true, true);
    if (moved && activeCanvasKey) {
      setLayoutUndoSnapshot({ key: activeCanvasKey, positions: beforePositions });
    }
    schedule(() => void reactFlow.fitView({ padding: 0.2, duration: 250 }), 60);
  }, [canvasNodes, canvasEdges, setNodes, activeCanvasKey, reactFlow, schedule]);

  const handleRevertAutoLayout = useCallback(() => {
    if (!layoutUndoSnapshot || layoutUndoSnapshot.key !== activeCanvasKey) {
      setLayoutUndoSnapshot(null);
      return;
    }
    if (useAppStore.getState().getActiveCanvas()?.nodes !== canvasNodes) return;
    const { positions } = layoutUndoSnapshot;
    const restored = canvasNodes.map((node) => {
      const prev = positions[node.id];
      return prev ? { ...node, position: prev } : node;
    });
    setNodes(restored, true, true);
    setLayoutUndoSnapshot(null);
    schedule(() => void reactFlow.fitView({ padding: 0.2, duration: 220 }), 60);
  }, [layoutUndoSnapshot, activeCanvasKey, canvasNodes, setNodes, reactFlow, schedule]);

  const spawnDroppedFiles = useCallback(
    async (files: File[], flowOrigin: { x: number; y: number }, targetNodeId?: string | null) => {
      if (!activeProjectId || !activeCanvasId) {
        pushToast(isZh ? '请先打开一个项目' : 'Open a project first', 'warning');
        return;
      }
      await spawnLocalFilesToCanvas({
        projectId: activeProjectId,
        canvasId: activeCanvasId,
        files,
        flowOrigin,
        targetNodeId,
        isZh,
      });
    },
    [activeProjectId, activeCanvasId, pushToast, isZh],
  );

  const spawnDroppedInternalAsset = useCallback(
    async (source: AssetItem, flowOrigin: { x: number; y: number }, targetNodeId?: string | null) => {
      if (!activeProjectId || !activeCanvasId) {
        pushToast(isZh ? '请先打开一个项目' : 'Open a project first', 'warning');
        return;
      }

      const dropProjectId = activeProjectId;
      const dropCanvasId = activeCanvasId;
      let asset = source;
      if (isCrossStudioAsset(source)) {
        try {
          const imported = await api.importWorkspaceAsset(dropProjectId, source);
          asset = mergeCopiedAssetMetadata(source, imported);
          void refreshProjectAssets(dropProjectId);
        } catch (err) {
          pushToast(
            err instanceof Error
              ? err.message
              : isZh
                ? '跨工作室资产安全导入失败'
                : 'Cross-studio asset import failed',
            'error',
          );
          return;
        }
        const current = useAppStore.getState();
        if (current.activeProjectId !== dropProjectId || current.activeCanvasId !== dropCanvasId) return;
      } else if (source.projectId && source.projectId !== dropProjectId) {
        try {
          const copied = await api.copyAsset(dropProjectId, source.projectId, source.relativePath);
          asset = mergeCopiedAssetMetadata(source, copied);
          void refreshProjectAssets(dropProjectId);
        } catch (err) {
          if (!isExternalAssetUrl(source.url)) {
            pushToast(err instanceof Error ? err.message : 'Asset copy failed', 'error');
            return;
          }
          // Synthetic/non-project external catalog items may 404 on copyAsset; fall back to source.
          asset = source;
        }
        const current = useAppStore.getState();
        if (current.activeProjectId !== dropProjectId || current.activeCanvasId !== dropCanvasId) return;
      }

      const position = computeDropPositions(flowOrigin, 1)[0];

      if (asset.kind === 'model3d') {
        if (!cloudEnabled('Sculta3D')) {
          pushToast(
            isZh ? '云端暂未开放 3D 导演台功能' : '3D Director Stage is not enabled in cloud mode',
            'info',
          );
          return;
        }
        const isLiveGlb = /\.(glb|gltf)$/i.test(asset.name) || /\.(glb|gltf)$/i.test(asset.relativePath);
        const targetStageNode = targetNodeId
          ? useAppStore.getState().getActiveCanvas()?.nodes.find((n) => n.id === targetNodeId && n.type === 'stage3d')
          : undefined;
        if (targetStageNode && isLiveGlb) {
          updateNode(targetStageNode.id, {
            status: 'completed',
            outputAssets: [asset],
            stage3d: {
              ...(targetStageNode.data.stage3d ?? { cameras: [], actors: [] }),
              glbRelativePath: asset.relativePath,
            },
          });
          return;
        }
        addNode('stage3d', {
          position,
          data: {
            label: asset.name,
            status: 'completed',
            outputAssets: [asset],
            stage3d: {
              cameras: [],
              actors: [],
              ...(isLiveGlb ? { glbRelativePath: asset.relativePath } : {}),
            },
          },
        });
        return;
      }

      if (asset.kind === 'script') {
        let rawText = asset.prompt ?? '';
        try {
          const url = api.getAssetFileUrl(dropProjectId, asset);
          if (url) {
            const resp = await fetch(url);
            if (resp.ok) {
              rawText = await resp.text();
            }
          }
        } catch {
          // Fall back to asset prompt metadata
        }
        const textData = buildTextNodeDataFromContent(rawText, asset.name);
        addNode(textData.nodeType, {
          position,
          data: {
            label: textData.label,
            status: 'completed',
            prompt: textData.prompt,
            outputText: textData.outputText,
            outputAssets: [asset],
            ...(textData.scriptShots ? { scriptShots: textData.scriptShots } : {}),
          },
        });
        return;
      }

      // OPEND-8432 FE slice: drop onto an existing compatible image/video/audio node fills it in place.
      const latestCanvas = useAppStore.getState().getActiveCanvas();
      const targetMediaNode = targetNodeId
        ? latestCanvas?.nodes.find((n) => n.id === targetNodeId)
        : undefined;
      if (
        targetMediaNode
        && isInPlaceMediaKind(asset.kind)
        && isCompatibleInPlaceDropNode(targetMediaNode, asset.kind)
      ) {
        const patch = buildInPlaceMediaFillPatch(targetMediaNode, asset);
        updateNode(targetMediaNode.id, patch, true, true);
        const nodeLabel = displayNodeLabel(targetMediaNode.data) || targetMediaNode.type;
        const hasDownstreamEdges = Boolean(
          latestCanvas?.edges.some((edge) => edge.source === targetMediaNode.id),
        );
        if (isCloud() && !source.projectId && isExternalAssetUrl(asset.url) && hasDownstreamEdges) {
          pushToast(
            isZh
              ? `已填入节点「${nodeLabel}」，但外部链接素材如需供下游云端生成建议先上传至资产库`
              : `Filled "${nodeLabel}"; upload external URL assets to the project library if needed by downstream cloud runs`,
            'info',
          );
        } else {
          pushToast(
            isZh
              ? `已将「${asset.name}」填入节点「${nodeLabel}」（保留全部连线）`
              : `Filled "${nodeLabel}" with "${asset.name}" (edges preserved)`,
            'success',
          );
        }
        return;
      }

      if (asset.kind !== 'image' && asset.kind !== 'video' && asset.kind !== 'audio') {
        pushToast(t.app.unsupportedCanvasAsset, 'warning');
        return;
      }
      const nodeType: NodeType = asset.kind;
      const inferredAr = inferAspectRatioFromDimensions(asset.width, asset.height);
      addNode(nodeType, {
        position,
        data: {
          label: asset.name,
          status: 'completed',
          outputAssets: [asset],
          ...(inferredAr ? { aspectRatio: inferredAr } : {}),
          ...(asset.durationSec ? { durationSec: asset.durationSec } : {}),
          ...(asset.prompt ? { prompt: asset.prompt } : {}),
          ...(asset.model ? { model: asset.model } : {}),
        },
      });
    },
    [activeProjectId, activeCanvasId, addNode, updateNode, refreshProjectAssets, pushToast, isZh],
  );

  const hasSupportedDragPayload = useCallback((dt: DataTransfer | null): boolean => {
    if (!dt) return false;
    const types = Array.from(dt.types ?? []);
    return (
      types.includes('Files') ||
      types.includes(OPENTV_ASSET_MIME) ||
      types.includes(OPENTV_PRESET_MIME) ||
      types.includes(OPENTV_NODE_TYPE_MIME) ||
      types.includes('text/plain')
    );
  }, []);

  const handleCanvasDragEnter = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!hasSupportedDragPayload(e.dataTransfer)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDragOver(true);
    },
    [hasSupportedDragPayload],
  );

  const handleCanvasDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!hasSupportedDragPayload(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (!isDragOver) setIsDragOver(true);
      const dropNodeEl = (e.target as HTMLElement | null)?.closest('.react-flow__node') as HTMLElement | null;
      const hoveredId = dropNodeEl?.getAttribute('data-id') ?? null;
      const draggedKind = inferDraggedKindForHover(e.dataTransfer);
      const compatibleTarget = hoveredId && draggedKind
        ? canvasNodes.find((n) => n.id === hoveredId && isCompatibleInPlaceDropNode(n, draggedKind))?.id ?? null
        : null;
      setDropTargetNodeId((prev) => (prev === compatibleTarget ? prev : compatibleTarget));
    },
    [hasSupportedDragPayload, isDragOver, canvasNodes],
  );

  const handleCanvasDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (dragDepthRef.current > 0) {
      dragDepthRef.current -= 1;
    }
    if (dragDepthRef.current === 0 || !e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) {
      dragDepthRef.current = 0;
      setIsDragOver(false);
      setDropTargetNodeId(null);
    }
  }, []);

  const handleCanvasDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      dragDepthRef.current = 0;
      setIsDragOver(false);
      setDropTargetNodeId(null);
      setDraggedInternalAssetKind(null);
      if (!hasSupportedDragPayload(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();

      const flowPos = reactFlow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const dropNodeEl = (e.target as HTMLElement | null)?.closest('.react-flow__node') as HTMLElement | null;
      const targetNodeId = dropNodeEl?.getAttribute('data-id') ?? null;

      const rawAsset = e.dataTransfer.getData(OPENTV_ASSET_MIME);
      if (rawAsset) {
        try {
          const parsed = JSON.parse(rawAsset) as AssetItem;
          void spawnDroppedInternalAsset(parsed, flowPos, targetNodeId);
        } catch {
          // Ignore malformed drag payload
        }
        return;
      }

      const rawPreset = e.dataTransfer.getData(OPENTV_PRESET_MIME);
      if (rawPreset) {
        try {
          const preset = JSON.parse(rawPreset) as MaterialPreset;
          const localizedSnippet = getMaterialPresetPromptSnippet(preset, locale);
          const localizedName = isZh ? preset.name : preset.nameEn;
          const targetType: NodeType = preset.category === 'character' ? 'image' : 'text';
          const position = computeDropPositions(flowPos, 1)[0];
          addNode(targetType, {
            position,
            data: {
              label:
                preset.category === 'character'
                  ? `${isZh ? '角色' : 'Character'}: ${localizedName}`
                  : localizedName,
              prompt: localizedSnippet,
              ...(targetType === 'text' ? { outputText: localizedSnippet, status: 'completed' } : {}),
              aspectRatio: preset.aspectHint ?? '9:16',
              presets: addNodeStylePreset(undefined, preset.category, preset.id).presets,
            },
          });
        } catch {
          // Ignore malformed preset payload
        }
        return;
      }

      const rawNodeType = e.dataTransfer.getData(OPENTV_NODE_TYPE_MIME) as NodeType | '';
      if (rawNodeType) {
        const position = computeDropPositions(flowPos, 1)[0];
        addNode(rawNodeType, { position });
        return;
      }

      const files = Array.from(e.dataTransfer.files ?? []);
      if (files.length === 1 && isZipArchiveFile(files[0].name)) {
        void (async () => {
          try {
            if (!await confirmCanvasLeave()) return;
            const imported = await useAppStore.getState().importProjectZip(files[0]);
            const cid =
              useAppStore.getState().activeCanvasId ??
              imported.activeCanvasId ??
              imported.canvases?.[0]?.id;
            navigateApp(buildWorkspacePath(imported.id, 'canvas', cid));
          } catch (err) {
            pushToast(
              err instanceof Error
                ? err.message
                : isZh
                  ? '项目包导入失败'
                  : 'Bundle import failed',
              'error',
            );
          }
        })();
        return;
      }
      if (files.length > 0) {
        void spawnDroppedFiles(files, flowPos, targetNodeId);
        return;
      }

      const plainText = e.dataTransfer.getData('text/plain')?.trim();
      if (plainText) {
        const textData = buildTextNodeDataFromContent(plainText);
        const position = computeDropPositions(flowPos, 1)[0];
        addNode('text', {
          position,
          data: {
            label: textData.label,
            status: 'completed',
            prompt: textData.prompt,
            outputText: textData.outputText,
          },
        });
      }
    },
    [
      hasSupportedDragPayload,
      reactFlow,
      spawnDroppedInternalAsset,
      addNode,
      isZh,
      pushToast,
      spawnDroppedFiles,
    ],
  );

  useEffect(() => {
    if (checkingDraft) return;
    const onFocusNode = (ev: Event) => {
      const detail = (ev as CustomEvent<{ nodeId?: string }>).detail;
      if (!detail?.nodeId) return;
      const target = canvasNodes.find((n) => n.id === detail.nodeId);
      if (!target) return;
      centerOnNode(target, { duration: 280 });
    };

    const onAddCenter = (ev: Event) => {
      const detail = (ev as CustomEvent<{ nodeType?: NodeType }>).detail;
      if (!detail?.nodeType) return;
      spawnNodeAtCenter(detail.nodeType);
    };

    const onInsertSubgraph = (ev: Event) => {
      const detail = (ev as CustomEvent<{ templateId?: string }>).detail;
      if (!detail?.templateId) return;
      void insertTemplateSubgraphAtCenter(detail.templateId);
    };

    const onAutoLayoutEv = () => handleAutoLayout();
    const onKeyDown = (ev: KeyboardEvent) => {
      if (isEditableTarget(ev.target)) return;
      if (ev.code === 'Space' && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
        ev.preventDefault();
        setSpacePanning(true);
        return;
      }
      const isMod = ev.metaKey || ev.ctrlKey;
      if (isMod) {
        const lower = ev.key.toLowerCase();
        if (lower === 'a' && !ev.shiftKey && !ev.altKey) {
          const state = useAppStore.getState();
          if (!state.modal && !document.querySelector('[role="dialog"], [role="alertdialog"]')) {
            const ids = (state.getActiveCanvas()?.nodes ?? []).map((n) => n.id);
            if (ids.length > 0) {
              ev.preventDefault();
              state.setSelectedNodeIds(ids);
              return;
            }
          }
        }
        if (lower === 'c') {
          const state = useAppStore.getState();
          if (state.selectedNodeIds.length > 0 && !window.getSelection()?.toString()) {
            ev.preventDefault();
            const count = copySelectedNodes();
            if (count > 0) {
              pushToast(
                isZh ? `已复制 ${count} 个节点` : `Copied ${count} node(s)`,
                'info',
              );
            }
            return;
          }
        }
        if (lower === 'v') {
          const state = useAppStore.getState();
          if (state.clipboard && state.clipboard.nodes.length > 0) {
            ev.preventDefault();
            pasteClipboardNodes();
            return;
          }
        }
        if (lower === 'd') {
          const state = useAppStore.getState();
          if (state.selectedNodeIds.length > 0) {
            ev.preventDefault();
            duplicateSelectedNodes();
            return;
          }
        }
        if (ev.altKey) return;
        if (ev.key === '0') {
          ev.preventDefault();
          dismissCanvasMenus();
          void reactFlow.fitView({ padding: 0.18, duration: 220 });
          return;
        }
        if (ev.key === '1') {
          ev.preventDefault();
          dismissCanvasMenus();
          void reactFlow.zoomTo(1, { duration: 200 });
          return;
        }
        if (ev.key === '=' || ev.key === '+') {
          ev.preventDefault();
          dismissCanvasMenus();
          void reactFlow.zoomIn({ duration: 150 });
          return;
        }
        if (ev.key === '-') {
          ev.preventDefault();
          dismissCanvasMenus();
          void reactFlow.zoomOut({ duration: 150 });
          return;
        }
      }
      if ((ev.key === 'v' || ev.key === 'V') && !isMod) {
        useAppStore.getState().setCanvasToolMode('select');
      } else if ((ev.key === 'h' || ev.key === 'H') && !isMod) {
        useAppStore.getState().setCanvasToolMode('pan');
      }
    };

    const onKeyUp = (ev: KeyboardEvent) => {
      if (ev.code === 'Space') {
        setSpacePanning(false);
      }
    };

    const onWindowBlur = () => {
      setSpacePanning(false);
    };

    const onWindowDragOver = (ev: DragEvent) => {
      if (ev.dataTransfer?.types && Array.from(ev.dataTransfer.types).includes('Files')) {
        ev.preventDefault();
      }
    };

    const onWindowDrop = (ev: DragEvent) => {
      if (ev.dataTransfer?.types && Array.from(ev.dataTransfer.types).includes('Files')) {
        const target = ev.target as HTMLElement | null;
        if (!target?.closest('.otv-flow-wrap') && !target?.closest('input[type="file"]')) {
          ev.preventDefault();
        }
      }
    };

    const onPaste = (ev: ClipboardEvent) => {
      if (isEditableTarget(ev.target)) return;
      const files = Array.from(ev.clipboardData?.files ?? []);
      if (files.length === 0 || !stageRef.current) return;
      ev.preventDefault();
      const rect = stageRef.current.getBoundingClientRect();
      const center = reactFlow.screenToFlowPosition({
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      });
      void spawnDroppedFiles(files, center);
    };

    const { uiEvents } = useAppStore.getState();
    uiEvents.addEventListener('opentv:focus-node', onFocusNode);
    uiEvents.addEventListener('opentv:add-node-center', onAddCenter);
    uiEvents.addEventListener('opentv:insert-template-subgraph', onInsertSubgraph);
    uiEvents.addEventListener('opentv:auto-layout', onAutoLayoutEv);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('dragover', onWindowDragOver);
    window.addEventListener('drop', onWindowDrop);
    window.addEventListener('paste', onPaste);
    return () => {
      uiEvents.removeEventListener('opentv:focus-node', onFocusNode);
      uiEvents.removeEventListener('opentv:add-node-center', onAddCenter);
      uiEvents.removeEventListener('opentv:insert-template-subgraph', onInsertSubgraph);
      uiEvents.removeEventListener('opentv:auto-layout', onAutoLayoutEv);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('dragover', onWindowDragOver);
      window.removeEventListener('drop', onWindowDrop);
      window.removeEventListener('paste', onPaste);
    };
  }, [
    checkingDraft, canvasNodes, reactFlow, addNode,
    centerOnNode,
    spawnNodeAtCenter,
    insertTemplateSubgraphAtCenter,
    handleAutoLayout,
    copySelectedNodes,
    pasteClipboardNodes,
    duplicateSelectedNodes,
    dismissCanvasMenus,
    pushToast,
    isZh,
    spawnDroppedFiles,
  ]);

  // Listen for Voice Companion viewport controls (zoom / fitView).
  useEffect(() => {
    const onVoiceCanvas = (ev: Event) => {
      const op = (ev as CustomEvent<{ op?: string }>).detail?.op;
      if (op === 'zoomIn') void reactFlow.zoomIn({ duration: 220 });
      else if (op === 'zoomOut') void reactFlow.zoomOut({ duration: 220 });
      else if (op === 'fitView') void reactFlow.fitView({ padding: 0.18, duration: 260 });
    };
    window.addEventListener('opentv:voice-canvas', onVoiceCanvas);
    return () => window.removeEventListener('opentv:voice-canvas', onVoiceCanvas);
  }, [reactFlow]);

  // Unified non-passive Mac/Windows wheel, trackpad two-finger pan & pinch zoom engine
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    let lastGestureScale = 1;

    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.nowheel')) return;

      e.preventDefault();
      e.stopPropagation();
      markManualViewport();
      dismissCanvasMenus();

      const vp = reactFlow.getViewport();
      const action = classifyWheel(e, canvasInputMode, clientPlatform);
      const { dx, dy } = normalizeWheelDeltas(e);

      if (action === 'pan') {
        void reactFlow.setViewport({
          x: vp.x - dx,
          y: vp.y - dy,
          zoom: vp.zoom,
        });
        return;
      }

      if (action === 'horizontal-pan') {
        const horiz = Math.abs(dx) > Math.abs(dy) ? dx : dy;
        void reactFlow.setViewport({
          x: vp.x - horiz,
          y: vp.y,
          zoom: vp.zoom,
        });
        return;
      }

      const rect = el.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;
      const sensitivity = e.ctrlKey || e.metaKey ? 0.01 : 0.0022;
      const nextZoom = Math.min(3.0, Math.max(0.08, vp.zoom * Math.exp(-dy * sensitivity)));
      const scaleRatio = nextZoom / vp.zoom;
      const nextX = cursorX - (cursorX - vp.x) * scaleRatio;
      const nextY = cursorY - (cursorY - vp.y) * scaleRatio;
      void reactFlow.setViewport({ x: nextX, y: nextY, zoom: nextZoom });
    };

    const onGestureStart = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.nowheel')) return;
      e.preventDefault();
      markManualViewport();
      dismissCanvasMenus();
      lastGestureScale = (e as unknown as { scale?: number }).scale ?? 1;
    };

    const onGestureChange = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.nowheel')) return;
      e.preventDefault();
      markManualViewport();
      const ge = e as unknown as { scale?: number; clientX?: number; clientY?: number };
      const scale = ge.scale ?? 1;
      const factor = lastGestureScale > 0 ? scale / lastGestureScale : 1;
      lastGestureScale = scale;
      if (!Number.isFinite(factor) || factor === 1) return;

      const vp = reactFlow.getViewport();
      const rect = el.getBoundingClientRect();
      const cursorX = (ge.clientX ?? rect.left + rect.width / 2) - rect.left;
      const cursorY = (ge.clientY ?? rect.top + rect.height / 2) - rect.top;
      const nextZoom = Math.min(3.0, Math.max(0.08, vp.zoom * factor));
      const ratio = nextZoom / vp.zoom;
      void reactFlow.setViewport({
        x: cursorX - (cursorX - vp.x) * ratio,
        y: cursorY - (cursorY - vp.y) * ratio,
        zoom: nextZoom,
      });
    };

    el.addEventListener('wheel', onWheel, { passive: false, capture: true });
    el.addEventListener('gesturestart', onGestureStart, { passive: false });
    el.addEventListener('gesturechange', onGestureChange, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel, { capture: true });
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
    };
  }, [reactFlow, canvasInputMode, clientPlatform, classifyWheel, dismissCanvasMenus, markManualViewport]);

  const openSpawnPickerAt = (clientX: number, clientY: number) => {
    if (!stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const flowPos = reactFlow.screenToFlowPosition({ x: clientX, y: clientY });
    setQuickConnect(null);
    setContextMenu(null);
    setSpawnPicker({
      anchorScreenX: clientX - rect.left,
      anchorScreenY: clientY - rect.top,
      flowX: Math.round(flowPos.x),
      flowY: Math.round(flowPos.y),
    });
  };

  const singleSelectedNode = useMemo(
    () =>
      selectedNodeIds.length === 1
        ? canvasNodes.find((n) => n.id === selectedNodeId)
        : undefined,
    [canvasNodes, selectedNodeId, selectedNodeIds.length],
  );

  const isModalOpen = useCallback(() => Boolean(useAppStore.getState().modal), []);
  const fitRevision = useTemplateAutoLayout({
    canvas,
    nodesInitialized,
    dimsTick,
    measuredRef,
    reactFlow,
    setNodes: useCallback((nodes, persist, recordHistory) => {
      if (useAppStore.getState().getActiveCanvas() === canvas) setNodes(nodes, persist, recordHistory);
    }, [canvas, setNodes]),
    dismissCanvasMenus,
    onAutoLayout: handleAutoLayout,
    isModalOpen,
  });

  // Keep stage dimensions reactive so anchored overlays re-clamp on window/sidebar resize
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const bar = el.querySelector<HTMLElement>('.otv-canvas-bottom-bar');
    const ro = new ResizeObserver(() => {
      const { width: w, height: h, top } = el.getBoundingClientRect();
      const barTop = bar ? Math.floor(bar.getBoundingClientRect().top - top) : h;
      setStageSize((prev) =>
        prev.w === w && prev.h === h && prev.barTop === barTop ? prev : { w, h, barTop },
      );
    });
    ro.observe(el);
    if (bar) ro.observe(bar, { box: 'border-box' });
    return () => ro.disconnect();
  }, []);

  // Prefer the existing below/above anchors when the selected card and dock both fit.
  const dockAnchor = useMemo((): {
    style?: React.CSSProperties;
    panUp?: number;
    fitBottom?: number;
    needsRoom?: boolean;
    placement: 'bottom' | 'top';
    popoverDirection: 'up' | 'down';
  } => {
    if (!singleSelectedNode || !stageRef.current) {
      return { style: undefined, placement: 'bottom', popoverDirection: 'up' };
    }
    const rect = stageRef.current.getBoundingClientRect();
    const stageW = stageSize.w || rect.width;
    const stageH = stageSize.h || rect.height;
    if (!stageW || !stageH) {
      return { style: undefined, placement: 'bottom', popoverDirection: 'up' };
    }
    const measured = measuredRef.current[singleSelectedNode.id];
    const fallbackDim = getDefaultNodeDimensions(
      singleSelectedNode.type,
      singleSelectedNode.data?.aspectRatio,
    );
    const nodeWidth = measured?.width ?? fallbackDim.width;
    const nodeHeight = measured?.height ?? fallbackDim.height;
    const selectedPos = finitePosition(singleSelectedNode.position);

    const nodeCenterX =
      selectedPos.x * viewport.zoom + viewport.x + (nodeWidth / 2) * viewport.zoom;
    const nodeTopY = selectedPos.y * viewport.zoom + viewport.y;
    const nodeBottomY = nodeTopY + nodeHeight * viewport.zoom;

    const dockHalfW = Math.min(370, (stageW - 32) / 2);
    const clampedLeft = Math.min(
      Math.max(nodeCenterX, dockHalfW + 16),
      stageW - dockHalfW - 16,
    );

    const visualDock = singleSelectedNode.type === 'image' || singleSelectedNode.type === 'video';
    const isStage3D = singleSelectedNode.type === 'stage3d';
    const bottomSafeEdge = Math.floor(Math.min(stageH - 60, (stageSize.barTop || stageH) - 12));
    const estimatedDockH = Math.min(estimateDockHeight(singleSelectedNode.type), Math.max(40, bottomSafeEdge - 100));
    const gap = 8;
    // Leave clearance above the node for both the floating eyebrow title (~28px*zoom)
    // and the 36px NodeActions toolbar so a flipped dock never obscures them.
    const topClearance = Math.round(30 * viewport.zoom) + 56;
    const belowTop = Math.max(16, Math.ceil(nodeBottomY + gap));
    const roomBelow = bottomSafeEdge - belowTop;
    const spaceAbove = nodeTopY - topClearance - 12;
    const compactHeight = Math.min(isStage3D ? 96 : 200, estimatedDockH);
    const panUp = Math.min(Math.max(0, estimatedDockH - roomBelow), Math.max(0, nodeTopY - 44));
    const fitBottom = stageH - bottomSafeEdge + estimatedDockH + gap;
    const flipAbove = spaceAbove >= estimatedDockH && roomBelow < estimatedDockH;
    if (flipAbove || (roomBelow < compactHeight && spaceAbove >= compactHeight)) {
      const clampedTop = Math.min(nodeTopY - topClearance, bottomSafeEdge);
      const dockTopEdge = clampedTop - estimatedDockH;
      const spaceBelowDock = stageH - clampedTop - 16;
      const spaceAboveDock = dockTopEdge - 12;
      const popoverDirection: 'up' | 'down' =
        spaceBelowDock >= 240 || spaceBelowDock >= spaceAboveDock ? 'down' : 'up';
      const availablePopoverSpace = popoverDirection === 'down' ? spaceBelowDock : spaceAboveDock;
      const popoverMaxHeight = Math.max(148, Math.min(280, Math.floor(availablePopoverSpace - 14)));
      return {
        placement: 'top',
        // On resize/selection prefer a full bottom dock to a clipped top dock.
        panUp: !flipAbove && roomBelow + panUp > spaceAbove ? panUp : 0,
        fitBottom: !flipAbove && roomBelow + panUp < estimatedDockH ? fitBottom : undefined,
        popoverDirection,
        style: {
          left: `${Math.round(clampedLeft)}px`,
          top: `${Math.round(clampedTop)}px`,
          bottom: 'auto',
          transform: 'translate(-50%, -100%)',
          '--otv-dock-max-h': `${Math.floor(clampedTop - 8)}px`,
          '--otv-dock-popover-max-h': `${popoverMaxHeight}px`,
        } as React.CSSProperties,
      };
    }

    // If even a compact prompt won't fit below or above, place beside the card
    // only when side space is wide enough to avoid truncating dock controls.
    if (roomBelow < compactHeight) {
      const right = nodeCenterX <= stageW / 2;
      const halfCard = (nodeWidth * viewport.zoom) / 2;
      const cardLeft = nodeCenterX - halfCard;
      const cardRight = nodeCenterX + halfCard;
      const sideSpace = right ? stageW - cardRight : cardLeft;
      const minSideWidth = isStage3D ? 200 : visualDock ? 480 : 380;
      const width = Math.min(540, stageW - 24, Math.floor(sideSpace - 36));
      if (width >= minSideWidth) {
        const sideLeft = right
          ? Math.min(stageW - width - 12, Math.max(12, Math.round(cardRight + 24)))
          : Math.max(12, Math.round(cardLeft - width - 24));
        const sideTop = Math.max(16, Math.min(Math.round(nodeTopY), bottomSafeEdge - estimatedDockH));
        return {
          placement: 'bottom',
          panUp: roomBelow + panUp >= estimatedDockH ? panUp : Math.min(panUp, Math.max(0, -roomBelow)),
          popoverDirection: 'down',
          style: {
            left: `${sideLeft}px`,
            top: `${sideTop}px`,
            bottom: 'auto',
            width,
            transform: 'none',
            '--otv-dock-max-h': `${Math.max(120, bottomSafeEdge - sideTop)}px`,
          } as React.CSSProperties,
        };
      }
    }
    const maxDockTop = Math.max(16, bottomSafeEdge - estimatedDockH);
    const clampedTop = Math.min(
      belowTop + Math.min(6, Math.max(0, roomBelow - estimatedDockH)),
      maxDockTop,
    );
    const spaceAboveDock = clampedTop - 12;
    const spaceBelowDock = stageH - (clampedTop + estimatedDockH) - 16;
    const popoverDirection: 'up' | 'down' =
      spaceAboveDock >= 240 || spaceAboveDock >= spaceBelowDock ? 'up' : 'down';
    const availablePopoverSpace = popoverDirection === 'up' ? spaceAboveDock : spaceBelowDock;
    const popoverMaxHeight = Math.max(148, Math.min(280, Math.floor(availablePopoverSpace - 14)));
    return {
      placement: 'bottom',
      panUp,
      fitBottom: roomBelow + panUp < estimatedDockH ? fitBottom : undefined,
      needsRoom: roomBelow < compactHeight && (panUp > 0 || viewport.zoom > 0.08),
      popoverDirection,
      style: {
        left: `${Math.round(clampedLeft)}px`,
        top: `${Math.round(clampedTop)}px`,
        bottom: 'auto',
        transform: 'translateX(-50%)',
        '--otv-dock-max-h': `${Math.max(120, bottomSafeEdge - clampedTop)}px`,
        '--otv-dock-popover-max-h': `${popoverMaxHeight}px`,
      } as React.CSSProperties,
    };
  }, [singleSelectedNode, viewport, dimsTick, stageSize]);

  React.useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!minimapVisible || !stage || !singleSelectedNode) return;
    const map = stage.querySelector<HTMLElement>('.otv-minimap');
    const dock = stage.querySelector('.otv-param-dock-wrap');
    const bar = stage.querySelector('.otv-canvas-bottom-bar');
    if (!map || !dock || !bar) return;
    const place = () => {
      const frame = stage.getBoundingClientRect();
      const panel = dock.getBoundingClientRect();
      const bottom = bar.getBoundingClientRect().top - 16;
      const blocked = panel.right + 8 > frame.right - 16 - map.offsetWidth && panel.bottom + 8 > bottom - map.offsetHeight;
      const quick = stage.parentElement?.querySelector('.otv-quick-edit');
      const top = Math.max(frame.top + 12, noticeRef.current?.getBoundingClientRect().bottom ?? 0,
        (quick?.getBoundingClientRect().bottom ?? 0) + 8);
      const leftFree = panel.left - frame.left >= map.offsetWidth + 24;
      map.style.inset = !blocked ? '' : leftFree
        ? `auto auto ${frame.bottom - bottom}px 16px` : `${top - frame.top}px 16px auto auto`;
    };
    place();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    observer?.observe(dock);
    return () => {
      observer?.disconnect();
      map.style.removeProperty('inset');
    };
  }, [minimapVisible, dockAnchor, invalidNode?.id]);

  const makeDockRoom = React.useEffectEvent(() => {
    if (focusNodeId) return;
    if (dockAnchor.fitBottom && singleSelectedNode) {
      void reactFlow.fitView({
        nodes: [{ id: singleSelectedNode.id }],
        maxZoom: viewport.zoom,
        padding: { top: '44px', bottom: `${dockAnchor.fitBottom}px`, x: '24px' },
      });
      return;
    }
    const shift = dockAnchor.panUp ?? 0;
    if (shift > 0) void reactFlow.setViewport({ ...viewport, y: viewport.y - shift });
  });
  const selectedHeight = singleSelectedNode && measuredRef.current[singleSelectedNode.id]?.height;
  React.useLayoutEffect(() => {
    if (selectedHeight) makeDockRoom();
  }, [singleSelectedNode?.id, selectedHeight, stageSize, fitRevision]);
  useEffect(() => {
    if (!dockAnchor.needsRoom || !selectedHeight) return;
    const timer = window.setTimeout(() => makeDockRoom(), 120);
    return () => window.clearTimeout(timer);
  }, [dockAnchor.needsRoom, selectedHeight, viewport]);

  // OPEND-8433: auto-focus active remote stage nodes (applyRemoteCanvas diffs, running jobs, and host confirm focus)
  // while respecting manual pan/zoom gestures and active dock positioning.
  const remoteFocusStateRef = useRef<{
    canvasKey: string | null;
    prevNodes: CanvasNode[] | undefined;
    runningJobIds: Set<string>;
    queuedIds: Set<string>;
    timer: number | null;
    raf1: number | null;
    raf2: number | null;
  }>({
    canvasKey: null,
    prevNodes: undefined,
    runningJobIds: new Set(),
    queuedIds: new Set(),
    timer: null,
    raf1: null,
    raf2: null,
  });

  const activeCanvasCompositeKey = activeProjectId && activeCanvasId
    ? `${activeProjectId}:${activeCanvasId}`
    : null;

  const executeSmartNodeFocus = React.useEffectEvent((rawIds: readonly string[], force: boolean) => {
    const currentCanvas = useAppStore.getState().getActiveCanvas();
    if (!currentCanvas || rawIds.length === 0) return;
    if (!force) {
      if (focusNodeId || dockAnchor.needsRoom) return;
      if (Date.now() - lastManualViewportAtRef.current < 12_000) return;
    }
    const targetIds = selectFocusTargetNodeIds(rawIds, currentCanvas.nodes, currentCanvas.edges);
    if (targetIds.length === 0) return;
    const st = remoteFocusStateRef.current;
    if (st.raf1 !== null) cancelAnimationFrame(st.raf1);
    if (st.raf2 !== null) cancelAnimationFrame(st.raf2);
    // Defer 2 animation frames so newly authored remote nodes finish measuring in ReactFlow before fitView.
    st.raf1 = requestAnimationFrame(() => {
      st.raf1 = null;
      st.raf2 = requestAnimationFrame(() => {
        st.raf2 = null;
        if (!force && Date.now() - lastManualViewportAtRef.current < 12_000) return;
        const latestCanvas = useAppStore.getState().getActiveCanvas();
        if (!latestCanvas) return;
        const presentNodes = targetIds
          .filter((id) => latestCanvas.nodes.some((n) => n.id === id))
          .map((id) => ({ id }));
        if (presentNodes.length === 0) return;
        void reactFlow.fitView({
          nodes: presentNodes,
          padding: 0.28,
          minZoom: 0.35,
          maxZoom: 1.0,
          duration: 360,
        });
      });
    });
  });

  const queueSmartNodeFocus = React.useEffectEvent((ids: readonly string[], force: boolean) => {
    if (ids.length === 0) return;
    const st = remoteFocusStateRef.current;
    if (force) {
      if (st.timer !== null) {
        window.clearTimeout(st.timer);
        st.timer = null;
      }
      st.queuedIds.clear();
      executeSmartNodeFocus(ids, true);
      return;
    }
    for (const id of ids) st.queuedIds.add(id);
    if (st.timer !== null) window.clearTimeout(st.timer);
    st.timer = window.setTimeout(() => {
      st.timer = null;
      const batched = [...st.queuedIds];
      st.queuedIds.clear();
      executeSmartNodeFocus(batched, false);
    }, 260);
  });

  // Reset diff baselines whenever switching active canvas, and flush any buffered host focus request.
  useEffect(() => {
    const st = remoteFocusStateRef.current;
    if (st.timer !== null) {
      window.clearTimeout(st.timer);
      st.timer = null;
    }
    if (st.raf1 !== null) {
      cancelAnimationFrame(st.raf1);
      st.raf1 = null;
    }
    if (st.raf2 !== null) {
      cancelAnimationFrame(st.raf2);
      st.raf2 = null;
    }
    st.queuedIds.clear();
    st.canvasKey = activeCanvasCompositeKey;
    st.prevNodes = canvas?.nodes;
    st.runningJobIds = new Set(
      jobs
        .filter((j) => j.projectId === activeProjectId && j.canvasId === activeCanvasId && j.status === 'running')
        .map((j) => j.id),
    );
    return () => {
      if (st.timer !== null) {
        window.clearTimeout(st.timer);
        st.timer = null;
      }
      if (st.raf1 !== null) {
        cancelAnimationFrame(st.raf1);
        st.raf1 = null;
      }
      if (st.raf2 !== null) {
        cancelAnimationFrame(st.raf2);
        st.raf2 = null;
      }
    };
    // Intentionally keyed on canvas identity switch only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCanvasCompositeKey]);

  // Flush any host `opentv:focus-nodes` request once the target canvas has matching nodes hydrated.
  useEffect(() => {
    if (!activeProjectId || !activeCanvasId || !canvas?.nodes.length) return;
    const pending = consumeHostFocusRequest(activeProjectId, activeCanvasId, canvas.nodes);
    if (pending) {
      queueSmartNodeFocus(pending.nodeIds, pending.force !== false);
    }
  }, [activeProjectId, activeCanvasId, canvas?.nodes]);

  // Listen for live host `opentv:focus-nodes` messages (e.g. immediately after confirming a chat quote card).
  useEffect(() => {
    return subscribeHostFocusRequests((req) => {
      if (!activeProjectId || !activeCanvasId) return;
      if (req.projectId && req.projectId !== activeProjectId) return;
      if (req.canvasId && req.canvasId !== activeCanvasId) return;
      const currentNodes = useAppStore.getState().getActiveCanvas()?.nodes;
      if (!currentNodes?.length) return;
      const consumed = consumeHostFocusRequest(activeProjectId, activeCanvasId, currentNodes);
      if (consumed) {
        queueSmartNodeFocus(consumed.nodeIds, consumed.force !== false);
      }
    });
  }, [activeProjectId, activeCanvasId]);

  // Trigger focus on remote `applyRemoteCanvas` node diffs (new nodes, completed nodes, new outputs).
  useEffect(() => {
    if (!activeCanvasCompositeKey || !canvas) return;
    const st = remoteFocusStateRef.current;
    if (st.canvasKey !== activeCanvasCompositeKey) {
      st.canvasKey = activeCanvasCompositeKey;
      st.prevNodes = canvas.nodes;
      return;
    }
    if (remoteCanvasSyncSeq === 0 || lastRemoteCanvasSyncKey !== activeCanvasCompositeKey) {
      st.prevNodes = canvas.nodes;
      return;
    }
    const changed = diffRemoteFocusNodeIds(st.prevNodes, canvas.nodes);
    st.prevNodes = canvas.nodes;
    if (changed.length > 0) {
      queueSmartNodeFocus(changed, false);
    }
  }, [activeCanvasCompositeKey, canvas, remoteCanvasSyncSeq, lastRemoteCanvasSyncKey]);

  // Trigger focus when cloud jobs transition into `running` on the active canvas.
  useEffect(() => {
    if (!activeProjectId || !activeCanvasId) return;
    const st = remoteFocusStateRef.current;
    const newlyRunningNodeIds: string[] = [];
    const currentRunningIds = new Set<string>();
    for (const job of jobs) {
      if (job.projectId !== activeProjectId || job.canvasId !== activeCanvasId) continue;
      if (job.status === 'running') {
        currentRunningIds.add(job.id);
        if (!st.runningJobIds.has(job.id) && job.nodeId) {
          newlyRunningNodeIds.push(job.nodeId);
        }
      }
    }
    st.runningJobIds = currentRunningIds;
    if (newlyRunningNodeIds.length > 0) {
      queueSmartNodeFocus(newlyRunningNodeIds, false);
    }
  }, [activeProjectId, activeCanvasId, jobs]);

  const directorBranches = useMemo(
    () => getDirectorBranches(canvasNodes, canvasEdges),
    [canvasNodes, canvasEdges],
  );

  const pendingConnect = useMemo<PendingConnectState | null>(
    () =>
      quickConnect && quickConnect.origin === 'port-click'
        ? {
            nodeId: quickConnect.anchorNodeId,
            handleId: quickConnect.handleId,
            direction: quickConnect.direction,
          }
        : null,
    [quickConnect],
  );

  const interactionCtx = useMemo(
    () => ({
      attachMediaOnClick: agentBridge.enabled,
      activeConnect,
      pendingConnect,
      directorBranches,
      onPortQuickAdd: handlePortQuickAdd,
    }),
    [agentBridge.enabled, activeConnect, pendingConnect, directorBranches, handlePortQuickAdd],
  );

  const quickConnectDraftPath = useMemo(() => {
    if (quickConnect?.origin !== 'drag-blank' || !quickConnect.draftLine) return null;
    const { fromX, fromY, fromPosition, toX, toY, toPosition } = quickConnect.draftLine;
    const [path] = getBezierPath({
      sourceX: fromX,
      sourceY: fromY,
      sourcePosition: fromPosition,
      targetX: toX,
      targetY: toY,
      targetPosition: toPosition,
    });
    return path;
  }, [quickConnect]);

  const quickConnectOptions = useMemo(() => {
    if (!quickConnect) return [];
    return getUniversalQuickSpawnCatalog(
      quickConnect.anchorType,
      quickConnect.direction,
      quickConnect.handleId,
      quickConnect.anchorMode,
    );
  }, [quickConnect]);

  const stageRect = stageRef.current?.getBoundingClientRect();
  const stageWidth = stageSize.w || stageRect?.width || 1000;
  const stageHeight = stageSize.h || stageRect?.height || 700;
  const spawnPickerPos = spawnPicker
    ? computeSpawnPickerPosition({
        anchorScreenX: spawnPicker.anchorScreenX,
        anchorScreenY: spawnPicker.anchorScreenY,
        stageWidth,
        stageHeight,
        menuWidth: 228,
        menuHeight: 48 + Math.max(1, filteredSpawnNodes.length) * 34 + 108,
      })
    : null;

  const isPanMode = activeTool === 'pan' || spacePanning;
  const manualAttachNode = canAutoAttach(singleSelectedNode) ? undefined : singleSelectedNode;

  return (
    <CanvasInteractionContext.Provider value={interactionCtx}>
      <RunReviewDialog />
      <LazyStyle id="react-flow" css={reactFlowCss} />
      <LazyStyle id="dock-semantics" css={dockSemanticsCss} />
      <LazyStyle id="canvas-enhancements" css={canvasEnhancementsCss} />
      <div
        ref={stageRef}
        className={`otv-flow-wrap ${isPanMode ? 'otv-space-panning' : ''}`}
        data-connect-channel={activeConnect?.channel ?? undefined}
        data-connecting={activeConnect ? 'true' : undefined}
        data-draft-connecting={quickConnect?.origin === 'drag-blank' ? 'true' : undefined}
        onDragEnter={handleCanvasDragEnter}
        onDragOver={handleCanvasDragOver}
        onDragLeave={handleCanvasDragLeave}
        onDrop={handleCanvasDrop}
        onDoubleClick={(e) => {
          const el = e.target as HTMLElement;
          if (
            el.closest('.react-flow__node, .react-flow__nodesselection-rect, .otv-param-dock-wrap') ||
            el.closest('.otv-dock-popover') ||
            el.closest('.otv-canvas-bottom-bar') ||
            el.closest('.otv-layout-revert-bar') ||
            el.closest('.otv-multiselect-bar') ||
            el.closest('.otv-quick-connect-menu') ||
            el.closest('.otv-ctx-menu')
          ) {
            return;
          }
          openSpawnPickerAt(e.clientX, e.clientY);
        }}
      >
        {!workflowErrors && <WorkflowFailures noticeRef={measureNotice} />}
        {workflowErrors && issue && invalidNode && (
          <div ref={measureNotice} className="otv-toast-stack otv-workflow-errors" onDoubleClick={event => event.stopPropagation()}>
            <Alert
              className="otv-toast"
              variant="error"
              compact
              closable
              closeLabel={isZh ? '关闭提示' : 'Dismiss notification'}
              onClose={dismissWorkflowErrors}
              description={
                <>
                  <strong>#{workflowErrors.numbers.get(issue.nodeId)} {displayNodeLabel(invalidNode.data) || invalidNode.type}</strong>
                  {isZh ? '：' : ': '}{issue.message}
                </>
              }
              action={
                <>
                  <Button type="button" size="xs" variant="secondary" onClick={() => locateWorkflowError()}>
                    {isZh ? '定位到节点' : 'Locate node'}
                  </Button>
                  {workflowErrors.issues.length > 1 && (
                    <Button type="button" size="xs" variant="ghost" onClick={() => locateWorkflowError(true)}>
                      {isZh ? '下一个' : 'Next'} ({workflowErrors.index + 1}/{workflowErrors.issues.length})
                    </Button>
                  )}
                </>
              }
            />
          </div>
        )}
        <ReactFlow
          onlyRenderVisibleElements
          nodes={rfNodes}
          edges={rfEdges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          connectionLineComponent={FlowingConnectionLine}
          onNodesChange={handleNodesChange}
          onNodeClick={agentBridge.enabled && !isPanMode ? agentBridge.onNodeClick : undefined}
          onEdgesChange={handleEdgesChange}
          onDelete={handleElementsDelete}
          onNodeDragStart={handleNodeDragStart}
          onNodeDragStop={handleNodeDragStop}
          isValidConnection={handleIsValidConnection}
          onConnect={handleConnect}
          onConnectStart={handleConnectStart}
          onConnectEnd={handleConnectEnd}
          onMoveStart={(event) => {
            if (event) {
              markManualViewport();
              dismissCanvasMenus();
            }
          }}
          connectOnClick={false}
          connectionDragThreshold={5}
          deleteKeyCode={checkingDraft ? null : ['Backspace', 'Delete']}
          // Keep listening for keyup when Enter opens the editor so the next canvas shortcut works.
          onBeforeDelete={async () => canDeleteCanvasSelection(stageRef.current, useAppStore.getState(), productRoot)}
          onPaneClick={(e) => {
            dismissCanvasMenus();
            selectNode(null);
            const now = Date.now();
            if (now - lastPaneClickRef.current < 320) {
              openSpawnPickerAt(e.clientX, e.clientY);
              lastPaneClickRef.current = 0;
            } else {
              lastPaneClickRef.current = now;
            }
          }}
          onPaneContextMenu={(e) => {
            e.preventDefault();
            if (!stageRef.current) return;
            const rect = stageRef.current.getBoundingClientRect();
            const flowPos = reactFlow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
            setSpawnPicker(null);
            setQuickConnect(null);
            setContextMenu({
              kind: 'pane',
              screenX: e.clientX - rect.left,
              screenY: e.clientY - rect.top,
              flowX: Math.round(flowPos.x),
              flowY: Math.round(flowPos.y),
              runStaleDisabledReason: staleIds.length > 1 ? workflowDisabledReasonFor(staleIds) : undefined,
            });
          }}
          onNodeContextMenu={(e, node) => {
            const target = e.target;
            if (target instanceof HTMLElement && (target.matches('input, textarea') || target.isContentEditable)) return;
            e.preventDefault();
            if (!stageRef.current) return;
            const rect = stageRef.current.getBoundingClientRect();
            const canvasNode = nodesById.get(node.id);
            setSpawnPicker(null);
            setQuickConnect(null);
            const availability = canvasNode ? evaluateNodeAvailability(canvasNode) : undefined;
            const mediaIssue = canvasNode
              ? validateCanvasNodeMediaHealth(canvas, canvasNode, {
                  locale,
                  entities: activeEntities,
                  mediaHealth: canvasMediaHealth,
                })
              : null;
            const downstreamIds = findDownstreamNodeIds(canvasEdges, [node.id]);
            setContextMenu({
              kind: 'node',
              screenX: e.clientX - rect.left,
              screenY: e.clientY - rect.top,
              nodeId: node.id,
              nodeLabel: canvasNode ? displayNodeLabel(canvasNode.data) : node.id,
              isStale: canvasNode?.data.status === 'completed' && canvasNode?.data.stale === true,
              runDisabledReason:
                availability && !availability.ready
                  ? availability.reason
                  : mediaIssue?.message,
              runFromNodeDisabledReason: workflowDisabledReasonFor([node.id, ...downstreamIds]),
            });
          }}
          onEdgeContextMenu={(e, edge) => {
            e.preventDefault();
            if (!stageRef.current) return;
            const rect = stageRef.current.getBoundingClientRect();
            setSpawnPicker(null);
            setQuickConnect(null);
            setContextMenu({
              kind: 'edge',
              screenX: e.clientX - rect.left,
              screenY: e.clientY - rect.top,
              edgeId: edge.id,
            });
          }}
          panOnDrag={isPanMode ? true : [1]}
          selectionOnDrag={activeTool === 'select'}
          nodesDraggable={!isPanMode}
          nodesConnectable={!isPanMode}
          elementsSelectable={!isPanMode}
          zoomOnScroll={false}
          panOnScroll={false}
          zoomOnPinch={false}
          zoomOnDoubleClick={false}
          minZoom={0.08}
          maxZoom={3}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--otv-dot-color)" />
          {minimapVisible && (
            <MiniMap
              className="otv-minimap"
              pannable
              zoomable
              ariaLabel={isZh ? '小地图导航：点击定位，拖动平移画布' : 'MiniMap: click to center, drag to pan'}
              maskStrokeColor="var(--otv-focus)"
              maskStrokeWidth={2}
              onClick={(_event, point) => void reactFlow.setCenter(point.x, point.y, { zoom: reactFlow.getZoom() })}
              style={singleSelectedNode && (stageWidth < 640 || stageHeight < 600) ? { width: 112, height: 84 } : undefined}
            />
          )}
          {quickConnect?.origin === 'drag-blank' &&
            quickConnect.draftLine &&
            quickConnectDraftPath && (
              <ViewportPortal>
                <svg
                  className="otv-pending-connection-layer"
                  data-testid="quick-connect-draft-line"
                  data-channel={quickConnect.channel}
                  aria-hidden="true"
                >
                  <path
                    className={`otv-pending-connection-path otv-edge-ch-${quickConnect.channel}`}
                    d={quickConnectDraftPath}
                  />
                  <circle
                    className={`otv-pending-connection-dot otv-edge-ch-${quickConnect.channel}`}
                    cx={quickConnect.draftLine.toX}
                    cy={quickConnect.draftLine.toY}
                    r={3.5}
                  />
                </svg>
              </ViewportPortal>
            )}
        </ReactFlow>

        {/* Empty Canvas Onboarding */}
        {canvasNodes.length === 0 && (
          <div className="otv-empty-canvas-overlay">
            <div className="otv-empty-canvas-box">
              <div className="otv-empty-hint-pill">
                <span>{isZh ? '双击画布' : 'Double-click canvas'}</span>
                <RiCursorLine size={13} className="otv-empty-hint-icon" aria-hidden="true" />
                <span>{isZh ? '创建节点' : 'Create node'}</span>
              </div>

              <div className="otv-empty-cards-4">
                <Button
                  type="button"
                  variant="plain"
                  className="otv-empty-card"
                  title={isCloud()
                    ? (isZh ? '打开侧边栏资产库并上传素材' : 'Open Asset Library to upload files')
                    : (isZh ? '打开侧边栏资产库并上传本地文件' : 'Open Asset Library to upload local files')}
                  onClick={() => {
                    trackUiClick('project_import', 'link_folder', {
                      ...(activeProjectId ? { work_id: activeProjectId } : {}),
                    });
                    requestAssetDrawerTab('local');
                  }}
                >
                  <span className="otv-empty-card-icon">
                    <RiFolderAddLine size={20} aria-hidden="true" />
                  </span>
                  <span className="otv-empty-card-title">
                    {isCloud()
                      ? (isZh ? '云端资产库' : 'Cloud Asset Library')
                      : (isZh ? '连接本地资产库' : 'Local Asset Library')}
                  </span>
                </Button>

                <Button
                  type="button"
                  variant="plain"
                  className="otv-empty-card"
                  title={isZh ? '文生图、图生图与角色参考图' : 'Text-to-image, edits & reference frames'}
                  onClick={() => {
                    trackUiClick('canvas_create', 'add_node', {
                      option_value: 'image',
                      trigger: 'empty_guide',
                      ...(activeProjectId ? { work_id: activeProjectId } : {}),
                    });
                    spawnNodeAtCenter('image');
                  }}
                >
                  <span className="otv-empty-card-icon">
                    <RiImageAddLine size={20} aria-hidden="true" />
                  </span>
                  <span className="otv-empty-card-title">
                    {isZh ? '生成图片' : 'Generate Image'}
                  </span>
                </Button>

                <Button
                  type="button"
                  variant="plain"
                  className="otv-empty-card"
                  title={isZh ? '首帧、首尾帧与参考图生成视频' : 'Animate keyframes and references into video'}
                  onClick={() => {
                    trackUiClick('canvas_create', 'add_node', {
                      option_value: 'video',
                      trigger: 'empty_guide',
                      ...(activeProjectId ? { work_id: activeProjectId } : {}),
                    });
                    spawnNodeAtCenter('video');
                  }}
                >
                  <span className="otv-empty-card-icon">
                    <RiVideoLine size={20} aria-hidden="true" />
                  </span>
                  <span className="otv-empty-card-title">
                    {isZh ? '生成视频' : 'Generate Video'}
                  </span>
                </Button>

                <Button
                  type="button"
                  variant="plain"
                  className="otv-empty-card"
                  title={isZh ? '角色配音、环境音效与背景配乐' : 'Voiceover, sound effects & background music'}
                  onClick={() => {
                    trackUiClick('canvas_create', 'add_node', {
                      option_value: 'audio',
                      trigger: 'empty_guide',
                      ...(activeProjectId ? { work_id: activeProjectId } : {}),
                    });
                    spawnNodeAtCenter('audio');
                  }}
                >
                  <span className="otv-empty-card-icon">
                    <RiRhythmLine size={20} aria-hidden="true" />
                  </span>
                  <span className="otv-empty-card-title">
                    {isZh ? '生成音频' : 'Generate Audio'}
                  </span>
                </Button>
              </div>
              {agentBridge.enabled && !agentBridge.working && !agentBridge.failed && (
                <div className="otv-empty-agent-hint">
                  {t.agentCanvas.hint}
                </div>
              )}
            </div>
          </div>
        )}

        {agentBridge.enabled && selectedNodeIds.length < 2 && (agentBridge.failed || agentBridge.working || manualAttachNode) && (
          <div className="otv-multiselect-bar nowheel" role="toolbar" aria-label={t.agentCanvas.chatMedia}>
            {agentBridge.working ? (
              <span role="status">{t.agentCanvas.importing}</span>
            ) : agentBridge.failed && (
              <Button size="sm" onClick={agentBridge.retry}>{t.agentCanvas.retry}</Button>
            )}
            {manualAttachNode && (
              <Button size="sm" variant="plain" disabled={agentBridge.attaching}
                onClick={() => void agentBridge.attach([manualAttachNode])}>{t.agentCanvas.attach}</Button>
            )}
          </div>
        )}

        {/* Multi-Selection Top Action Toolbar */}
        {selectedNodeIds.length > 1 && (() => {
          const selectedNodes = selectedNodeIds
            .map((id) => nodesById.get(id))
            .filter((n): n is CanvasNode => Boolean(n));
          const mediaNodes = selectedNodes
            .filter((n) => n.type === 'video' || n.type === 'audio' || n.type === 'image')
            .sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y);
          const canAddToChat =
            isCloud() &&
            isStudioEmbed() &&
            typeof window !== 'undefined' &&
            window.self !== window.top &&
            Boolean(activeProjectId && activeCanvasId);

          const handleAddSelectedToChat = () => {
            if (!activeProjectId || !activeCanvasId || selectedNodes.length === 0) return;
            if (agentBridge.enabled) {
              void agentBridge.attach(selectedNodes);
              return;
            }
            const refs = selectedNodes.map((n) => ({
              id: n.id,
              type: n.type,
              label: displayNodeLabel(n.data),
              ...(n.data.prompt ? { prompt: n.data.prompt } : {}),
              ...(n.data.model ? { model: n.data.model } : {}),
              ...(n.data.status ? { status: n.data.status } : {}),
            }));
            if (isArtifactPaneEmbed()) {
              postTvCanvasAttachNodes({
                projectId: activeProjectId,
                canvasId: activeCanvasId,
                nodes: refs,
              });
              return;
            }
            const names = refs.slice(0, 6).map((r) => r.label).join(', ');
            const prompt = isZh
              ? `请基于当前画布选中的 ${refs.length} 个节点（${names}）继续优化或调整：`
              : `Continue working with the ${refs.length} selected canvas nodes (${names}): `;
            postSuperAgentHandoff({
              prompt,
              projectId: activeProjectId,
              canvasId: activeCanvasId,
            });
          };

          const handleSendSelectedToEditor = () => {
            if (mediaNodes.length === 0) return;
            const selectedEditor = selectedNodes.find((n) => n.type === 'editor');
            let targetEditor = selectedEditor;
            if (!targetEditor) {
              const maxX = Math.max(...mediaNodes.map((n) => finitePosition(n.position).x));
              const avgY =
                mediaNodes.reduce((sum, n) => sum + finitePosition(n.position).y, 0) /
                mediaNodes.length;
              targetEditor = addNode('editor', {
                position: { x: Math.round(maxX + 340), y: Math.round(avgY) },
                data: {
                  label: isZh ? '多轨剪辑工作台' : 'Multi-Track Video Editor',
                  aspectRatio: mediaNodes[0]?.data.aspectRatio ?? '9:16',
                },
              });
            }
            if (!targetEditor) return;
            for (const mediaNode of mediaNodes) {
              connectNodes(mediaNode.id, targetEditor.id);
            }
            openVideoEditor(targetEditor.id);
          };

          return (
            <MultiSelectBar
              selectedCount={selectedNodeIds.length}
              isZh={isZh}
              runDisabledReason={selectedRunDisabledReason}
              canSendToEditor={mediaNodes.length > 0}
              onAlign={(mode) => alignSelectedNodes(mode, measuredRef.current)}
              onRunSelected={() => {
                trackUiClick('canvas_run', 'run_selected', {
                  ...(activeProjectId ? { work_id: activeProjectId } : {}),
                });
                void runWorkflow({ nodeIds: selectedNodeIds });
              }}
              onAddToChat={canAddToChat ? handleAddSelectedToChat : undefined}
              onSendToEditor={handleSendSelectedToEditor}
              onSaveSubgraph={() => setSaveSubgraphOpen(true)}
              onDuplicateSelected={() => duplicateSelectedNodes(selectedNodeIds)}
              onDeleteSelected={() => deleteNodes(selectedNodeIds)}
              onClearSelection={() => selectNode(null)}
            />
          );
        })()}

        <SaveSubgraphDialog
          open={saveSubgraphOpen}
          selectedNodeIds={selectedNodeIds}
          internalEdgeCount={selectedInternalEdgeCount}
          isZh={isZh}
          onClose={() => setSaveSubgraphOpen(false)}
        />

        <input
          ref={spawnUploadInputRef}
          type="file"
          multiple
          accept={ASSET_UPLOAD_ACCEPT}
          className="hidden"
          onChange={(e) => void handleSpawnUploadChange(e)}
        />

        {/* Double-Click Quick Node Picker */}
        {spawnPicker && spawnPickerPos && (
          <div
            ref={spawnPickerRef}
            data-testid="canvas-spawn-picker"
            className="otv-popover otv-spawn-picker nowheel"
            style={{
              left: spawnPickerPos.left,
              top: spawnPickerPos.top,
              maxWidth: spawnPickerPos.maxWidth,
              maxHeight: spawnPickerPos.maxHeight,
            }}
          >
            <Input
              ref={spawnSearchInputRef}
              type="text"
              size="default"
              className="otv-spawn-picker-search"
              value={spawnQuery}
              onChange={(e) => setSpawnQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && filteredSpawnNodes.length > 0) {
                  e.preventDefault();
                  addNode(filteredSpawnNodes[0].type, {
                    position: { x: spawnPicker.flowX, y: spawnPicker.flowY },
                  });
                  setSpawnPicker(null);
                }
              }}
              placeholder={isZh ? '添加节点' : 'Add node'}
              aria-label={isZh ? '搜索节点' : 'Search nodes'}
              data-testid="canvas-spawn-search"
              suffix={<RiSearchLine size={14} className="otv-subtle" aria-hidden="true" />}
            />

            <div className="otv-spawn-picker-list">
              {filteredSpawnNodes.length > 0 ? (
                filteredSpawnNodes.map((item) => (
                  <Button
                    key={item.type}
                    type="button"
                    variant="plain"
                    className="otv-mention-item"
                    onClick={() => {
                      trackUiClick('canvas_create', 'add_node', {
                        option_value: item.type,
                        trigger: 'spawn_picker',
                        ...(activeProjectId ? { work_id: activeProjectId } : {}),
                      });
                      addNode(item.type, { position: { x: spawnPicker.flowX, y: spawnPicker.flowY } });
                      setSpawnPicker(null);
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
                      {item.icon}
                      <span>{isZh ? item.labelZh : item.labelEn}</span>
                    </span>
                    {item.isNew && (
                      <span className="otv-badge otv-badge-accent" style={{ height: 18, fontSize: 'var(--od-text-xs)' }}>
                        NEW
                      </span>
                    )}
                  </Button>
                ))
              ) : (
                <div className="otv-spawn-picker-empty">
                  {isZh ? '未找到匹配节点' : 'No matching nodes'}
                </div>
              )}
            </div>

            <div className="otv-spawn-picker-footer" data-testid="canvas-spawn-resources">
              <div className="otv-spawn-picker-section-title">
                {isZh ? '添加资源' : 'Add Resource'}
              </div>
              <Button
                type="button"
                variant="plain"
                className="otv-mention-item"
                data-testid="canvas-spawn-upload"
                onClick={() => {
                  pendingUploadOriginRef.current = { x: spawnPicker.flowX, y: spawnPicker.flowY };
                  setSpawnPicker(null);
                  spawnUploadInputRef.current?.click();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
                  <RiUpload2Line size={15} aria-hidden="true" />
                  <span>{isZh ? '上传' : 'Upload'}</span>
                </span>
              </Button>
              <Button
                type="button"
                variant="plain"
                className="otv-mention-item"
                data-testid="canvas-spawn-history"
                onClick={() => {
                  setSpawnPicker(null);
                  requestAssetDrawerTab('history');
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
                  <RiHistoryLine size={15} aria-hidden="true" />
                  <span>{isZh ? '从生成历史选择' : 'From Generation History'}</span>
                </span>
              </Button>
            </div>
          </div>
        )}

        {/* Click + Port or Drag-to-Blank Quick Connect Menu */}
        {quickConnect && (
          <QuickConnectMenu
            anchorNodeId={quickConnect.anchorNodeId}
            anchorHandleId={quickConnect.handleId}
            anchorScreenX={quickConnect.anchorScreenX}
            anchorScreenY={quickConnect.anchorScreenY}
            origin={quickConnect.origin}
            stageWidth={stageWidth}
            stageHeight={stageHeight}
            direction={quickConnect.direction}
            anchorLabel={quickConnect.anchorLabel}
            options={quickConnectOptions}
            isZh={isZh}
            onSelect={handleQuickConnectSelect}
            onClose={() => setQuickConnect(null)}
          />
        )}

        {/* Full-Resolution Media Lightbox */}
        <MediaLightbox />

        {/* Canvas File / Asset Drop Overlay */}
        {isDragOver && (
          <div className="otv-canvas-drop-overlay" data-testid="canvas-drop-overlay" aria-hidden="true">
            <div className="otv-canvas-drop-pill">
              <RiUpload2Line size={16} />
              <span>
                {isZh
                  ? '松开即可添加到画布（支持图片、视频、音频、文本、3D 模型）'
                  : 'Drop to add to canvas (image, video, audio, text, 3D)'}
              </span>
            </div>
          </div>
        )}

        {/* Right-Click Context Menu */}
        {contextMenu && (
          <CanvasContextMenu
            target={contextMenu}
            stageWidth={stageWidth}
            stageHeight={stageHeight}
            isZh={isZh}
            hasClipboard={Boolean(clipboard && clipboard.nodes.length > 0)}
            staleCount={staleIds.length}
            onAddNode={(type, flowX, flowY) => {
              trackUiClick('canvas_create', 'add_node', {
                option_value: type,
                trigger: 'context_menu',
                ...(activeProjectId ? { work_id: activeProjectId } : {}),
              });
              addNode(type, { position: { x: flowX, y: flowY } });
            }}
            onPaste={(flowX, flowY) => pasteClipboardNodes({ x: flowX, y: flowY })}
            onAutoLayout={handleAutoLayout}
            onFitView={() => void reactFlow.fitView({ padding: 0.2, duration: 250 })}
            onRunStale={() => {
              trackUiClick('canvas_run', 'run_stale', {
                ...(activeProjectId ? { work_id: activeProjectId } : {}),
              });
              void runStaleNodes();
            }}
            onRunNode={(nodeId) => {
              const target = nodesById.get(nodeId);
              trackUiClick('canvas_run', 'run_node', {
                ...(target?.type ? { option_value: target.type } : {}),
                trigger: 'context_menu',
                ...(activeProjectId ? { work_id: activeProjectId } : {}),
              });
              void runNode(nodeId);
            }}
            onRunFromNode={(nodeId) => void runFromNode(nodeId)}
            onBranchNode={(nodeId) => branchNode(nodeId)}
            onDuplicateNode={(nodeId) => duplicateNode(nodeId)}
            onCopyNode={(nodeId) => {
              const count = copySelectedNodes([nodeId]);
              if (count > 0) {
                pushToast(isZh ? '已复制节点' : 'Node copied', 'info');
              }
            }}
            onDeleteNode={(nodeId) => deleteNode(nodeId)}
            onDeleteEdge={(edgeId) => deleteEdges([edgeId])}
            onClose={() => setContextMenu(null)}
          />
        )}

        {/* Floating Node Parameter Dock (single selection only, unified across all node types including Stage3D) */}
        {singleSelectedNode && (
          <NodeParamDock
            key={singleSelectedNode.id}
            node={singleSelectedNode}
            anchorStyle={dockAnchor.style}
            placement={dockAnchor.placement}
            popoverDirection={dockAnchor.popoverDirection}
          />
        )}

        {/* Mac-style Bidirectional Canvas Overlay Scrollbars */}
        <CanvasScrollbars
          stageRef={stageRef}
          nodes={rfNodes}
          viewport={viewport}
          mode={canvasScrollbarMode}
          onSetViewport={(next) => void reactFlow.setViewport(next)}
        />

        {/* Auto-Layout Revert Floating Bar */}
        {layoutUndoSnapshot && layoutUndoSnapshot.key === activeCanvasKey && (
          <div
            className="otv-layout-revert-bar nowheel"
            role="status"
            data-testid="auto-layout-revert-bar"
          >
            <span className="otv-layout-revert-label">
              {isZh ? '已自动整理画布，是否保留？' : 'Canvas auto-arranged. Keep layout?'}
            </span>
            <div className="otv-layout-revert-actions">
              <Button
                type="button"
                variant="secondary"
                size="xs"
                data-testid="auto-layout-revert-btn"
                icon={<RiArrowGoBackLine size={12} aria-hidden="true" />}
                onClick={handleRevertAutoLayout}
              >
                <span>{isZh ? '还原' : 'Revert'}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-testid="auto-layout-keep-btn"
                icon={<RiCheckLine size={12} aria-hidden="true" />}
                onClick={() => setLayoutUndoSnapshot(null)}
              >
                <span>{isZh ? '保留' : 'Keep'}</span>
              </Button>
            </div>
          </div>
        )}

        {/* Bottom-Left Floating Toolbar */}
        <CanvasBottomBar
          workflowDisabledReasonFor={workflowDisabledReasonFor}
          activeTool={activeTool}
          zoomPercent={Math.round(viewport.zoom * 100)}
          onSetZoom={(z, immediate) => void reactFlow.zoomTo(z, { duration: immediate ? 0 : 200 })}
          onFitView={() => void reactFlow.fitView({ padding: 0.2, duration: 250 })}
          onAutoLayout={handleAutoLayout}
        />
      </div>
    </CanvasInteractionContext.Provider>
  );
};

export const CanvasWorkspace: React.FC = () => (
  <ReactFlowProvider>
    <CanvasInner />
  </ReactFlowProvider>
);
