import { apiPath } from '../../../../../../shared/public-base.ts';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type EdgeTypes,
  type Node,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import reactFlowCss from '@xyflow/react/dist/style.css?inline';
import RiArrowLeftLine from 'open-design-ui/icons/arrow-left-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiEyeLine from 'open-design-ui/icons/eye-line';
import RiFileCopyLine from 'open-design-ui/icons/file-copy-line';
import RiFileTextLine from 'open-design-ui/icons/file-text-line';
import RiFocus3Line from 'open-design-ui/icons/focus-3-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiLockLine from 'open-design-ui/icons/lock-line';
import RiMusic2Line from 'open-design-ui/icons/music-2-line';
import RiNodeTree from 'open-design-ui/icons/node-tree';
import RiVideoLine from 'open-design-ui/icons/video-line';
import { Button } from 'open-design-ui/button';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { ensureNonOverlappingLayout } from '@shared/canvas-graph';
import { getEdgeSemanticBadge } from '@shared/canvas-ports';
import type {
  AssetRef,
  CanvasEdge,
  CanvasNode,
  ModelDescriptor,
  TemplatePreviewCanvas as TemplatePreviewCanvasData,
  TemplatePreviewResponse,
} from '@shared/types';
import { LazyStyle } from '@/components/common/LazyStyle';
import { MediaLightbox } from '@/components/canvas/MediaLightbox';
import { SemanticEdge, type SemanticEdgeData } from '@/components/canvas/edges/SemanticEdge';
import { formatModelLabel, sanitizeTemplateNodeLabel } from '@/components/home/templateHelpers';
import { useAppStore } from '@/store/useAppStore';
import { openMediaLightbox } from '@/utils/nodeVisuals';
import templatePreviewCss from './template-preview.css?inline';

interface PreviewNodePayload extends Record<string, unknown> {
  node: CanvasNode;
  index: number;
  zh: boolean;
  liveModels: readonly ModelDescriptor[];
  isSelected: boolean;
  isConnected: boolean;
  isDimmed: boolean;
}

function isRenderableAssetUrl(url?: string): url is string {
  if (!url) return false;
  return url.startsWith('https://') || url.startsWith(apiPath('/api/opentv/')) || url.startsWith('data:');
}

function isVideoAsset(asset: AssetRef): boolean {
  if (asset.kind === 'video') return true;
  if (asset.mimeType?.startsWith('video/')) return true;
  const target = (asset.url || asset.relativePath || '').toLowerCase();
  return /\.(mp4|webm|mov)(?:[?#]|$)/.test(target);
}

function isImageAsset(asset: AssetRef): boolean {
  if (asset.kind === 'image') return true;
  if (asset.mimeType?.startsWith('image/')) return true;
  const target = (asset.url || asset.relativePath || '').toLowerCase();
  return /\.(png|jpe?g|webp|gif|avif)(?:[?#]|$)/.test(target);
}

function primaryNodeAsset(node: CanvasNode): AssetRef | undefined {
  const candidates = [
    ...(node.data?.outputAssets ?? []),
    ...(node.data?.inputAssets ?? []),
  ];
  return candidates.find((a) => isRenderableAssetUrl(a.url) && (isImageAsset(a) || isVideoAsset(a)));
}

function nodeTypeIcon(type: string) {
  switch (type) {
    case 'image':
      return <RiImageLine size={13} aria-hidden="true" />;
    case 'video':
    case 'editor':
      return <RiVideoLine size={13} aria-hidden="true" />;
    case 'audio':
      return <RiMusic2Line size={13} aria-hidden="true" />;
    case 'text':
    case 'script':
      return <RiFileTextLine size={13} aria-hidden="true" />;
    default:
      return <RiNodeTree size={13} aria-hidden="true" />;
  }
}

function nodeTypeTag(type: string): string {
  const key = (type || 'node').toLowerCase();
  const labels: Record<string, string> = {
    text: 'TEXT',
    script: 'SCRIPT',
    image: 'IMAGE',
    video: 'VIDEO',
    audio: 'AUDIO',
    editor: 'EDITOR',
    director: 'DIRECTOR',
    stage3d: '3D STAGE',
  };
  return labels[key] ?? key.toUpperCase().slice(0, 10);
}

const ReadOnlyPreviewNode: React.FC<NodeProps> = ({ data }) => {
  const payload = data as PreviewNodePayload;
  const { node, index, liveModels, isSelected, isConnected, isDimmed } = payload;
  const tag = nodeTypeTag(node.data?.nodeType || node.type);
  const label = sanitizeTemplateNodeLabel(node.data?.label, tag, index);
  const modelLabel = node.data?.model ? formatModelLabel(node.data.model, liveModels) : undefined;
  const promptText = (node.data?.prompt || node.data?.dialogueText || node.data?.outputText || '').trim();
  const media = primaryNodeAsset(node);
  const mediaUrl = media?.url;

  return (
    <div
      className="otv-tpl-preview-node"
      data-testid={`preview-node-${node.id}`}
      data-selected={isSelected ? 'true' : 'false'}
      data-connected={isConnected ? 'true' : 'false'}
      data-dimmed={isDimmed ? 'true' : 'false'}
    >
      <Handle type="target" position={Position.Left} className="otv-tpl-preview-handle" isConnectable={false} />
      <div className="otv-tpl-preview-node-head">
        <span className="otv-tpl-preview-node-type">
          {nodeTypeIcon(node.type)}
          {tag}
        </span>
        {modelLabel && (
          <span className="otv-tpl-preview-node-model" title={modelLabel}>
            {modelLabel}
          </span>
        )}
      </div>

      {media && isRenderableAssetUrl(mediaUrl) && (
        <div className="otv-tpl-preview-node-media">
          {isVideoAsset(media) ? (
            <video src={mediaUrl} muted playsInline preload="metadata" />
          ) : (
            <img src={mediaUrl} alt={label} loading="lazy" />
          )}
        </div>
      )}

      <div className="otv-tpl-preview-node-body">
        <div className="otv-tpl-preview-node-title" title={label}>
          {label}
        </div>
        {promptText && <p className="otv-tpl-preview-node-prompt">{promptText}</p>}
        {(node.data?.aspectRatio || node.data?.resolution || node.data?.durationSec) && (
          <div className="otv-tpl-preview-node-chips">
            {node.data.aspectRatio && <span className="otv-tpl-preview-chip">{node.data.aspectRatio}</span>}
            {node.data.resolution && <span className="otv-tpl-preview-chip">{node.data.resolution}</span>}
            {typeof node.data.durationSec === 'number' && (
              <span className="otv-tpl-preview-chip">{node.data.durationSec}s</span>
            )}
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Right} className="otv-tpl-preview-handle" isConnectable={false} />
    </div>
  );
};

const PREVIEW_NODE_TYPES: NodeTypes = {
  previewNode: ReadOnlyPreviewNode,
};

const PREVIEW_EDGE_TYPES: EdgeTypes = {
  semantic: SemanticEdge,
};

function hasDistinctFinitePositions(nodes: readonly CanvasNode[]): boolean {
  if (nodes.length <= 1) return true;
  const seen = new Set<string>();
  for (const n of nodes) {
    if (!n.position || !Number.isFinite(n.position.x) || !Number.isFinite(n.position.y)) return false;
    seen.add(`${Math.round(n.position.x)},${Math.round(n.position.y)}`);
  }
  return seen.size > 1;
}

interface InnerProps {
  preview: TemplatePreviewResponse;
  forking: boolean;
  canFork: boolean;
  onBack: () => void;
  onFork: () => void;
}

function TemplatePreviewCanvasInner({ preview, forking, canFork, onBack, onFork }: InnerProps) {
  const { fitView, setCenter } = useReactFlow();
  const locale = useAppStore((s) => s.locale);
  const liveModels = useAppStore((s) => s.models);
  const pushToast = useAppStore((s) => s.pushToast);
  const zh = locale === 'zh-CN';

  const [canvasIndex, setCanvasIndex] = useState(0);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    setCanvasIndex(0);
    setSelectedNodeId(null);
  }, [preview.template.id]);

  useEffect(() => () => window.clearTimeout(copyTimerRef.current), []);

  const activeCanvas: TemplatePreviewCanvasData | undefined =
    preview.canvases[canvasIndex] ?? preview.canvases[0];

  const laidOutNodes = useMemo<CanvasNode[]>(() => {
    const raw = activeCanvas?.nodes ?? [];
    const edges = activeCanvas?.edges ?? [];
    if (raw.length === 0) return [];
    if (hasDistinctFinitePositions(raw)) return raw;
    return ensureNonOverlappingLayout(raw, edges).nodes;
  }, [activeCanvas]);

  const activeEdges = useMemo<CanvasEdge[]>(() => activeCanvas?.edges ?? [], [activeCanvas]);

  const nodesById = useMemo(() => new Map(laidOutNodes.map((n) => [n.id, n])), [laidOutNodes]);

  const { upstreamIds, downstreamIds, connectedIds } = useMemo(() => {
    const up = new Set<string>();
    const down = new Set<string>();
    const all = new Set<string>();
    if (selectedNodeId) {
      all.add(selectedNodeId);
      for (const edge of activeEdges) {
        if (edge.target === selectedNodeId) {
          up.add(edge.source);
          all.add(edge.source);
        }
        if (edge.source === selectedNodeId) {
          down.add(edge.target);
          all.add(edge.target);
        }
      }
    }
    return { upstreamIds: up, downstreamIds: down, connectedIds: all };
  }, [activeEdges, selectedNodeId]);

  const rfNodes = useMemo<Node<PreviewNodePayload>[]>(
    () =>
      laidOutNodes.map((node, index) => ({
        id: node.id,
        type: 'previewNode',
        position: node.position,
        selected: node.id === selectedNodeId,
        draggable: false,
        connectable: false,
        data: {
          node,
          index,
          zh,
          liveModels,
          isSelected: node.id === selectedNodeId,
          isConnected: Boolean(selectedNodeId && node.id !== selectedNodeId && connectedIds.has(node.id)),
          isDimmed: Boolean(selectedNodeId && !connectedIds.has(node.id)),
        },
      })),
    [connectedIds, laidOutNodes, liveModels, selectedNodeId, zh],
  );

  const rfEdges = useMemo<Edge<SemanticEdgeData>[]>(
    () =>
      activeEdges.map((edge) => {
        const semantic = getEdgeSemanticBadge(edge, nodesById, zh);
        const highlighted =
          Boolean(selectedNodeId) && (edge.source === selectedNodeId || edge.target === selectedNodeId);
        return {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          type: 'semantic',
          animated: highlighted,
          style: selectedNodeId && !highlighted ? { opacity: 0.28 } : undefined,
          data: {
            channel: semantic.channel,
            semanticLabel: edge.label || semantic.label,
            flowing: highlighted,
          },
        };
      }),
    [activeEdges, nodesById, selectedNodeId, zh],
  );

  const handleFitView = useCallback(() => {
    void fitView({ padding: 0.16, duration: 260, maxZoom: 1.1 });
  }, [fitView]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void fitView({ padding: 0.16, duration: 200, maxZoom: 1.05 });
    }, 60);
    return () => window.clearTimeout(id);
  }, [canvasIndex, fitView, preview.template.id]);

  const focusNodeById = useCallback(
    (nodeId: string) => {
      setSelectedNodeId(nodeId);
      const target = nodesById.get(nodeId);
      if (target) {
        void setCenter(target.position.x + 134, target.position.y + 90, { zoom: 0.95, duration: 260 });
      }
    },
    [nodesById, setCenter],
  );

  const copyText = useCallback(
    async (text: string, key: string, toastLabel: string) => {
      if (!text.trim()) return;
      try {
        await navigator.clipboard.writeText(text);
        setCopiedKey(key);
        pushToast(toastLabel, 'success');
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1800);
      } catch {
        pushToast(zh ? '复制失败，请手动选中复制' : 'Failed to copy text', 'error');
      }
    },
    [pushToast, zh],
  );

  const selectedNode = selectedNodeId ? nodesById.get(selectedNodeId) : undefined;
  const selectedIndex = selectedNode ? laidOutNodes.findIndex((n) => n.id === selectedNode.id) : -1;
  const selectedAssets = useMemo(() => {
    if (!selectedNode) return [];
    const seen = new Set<string>();
    const out: Array<{ role: 'input' | 'output'; asset: AssetRef }> = [];
    for (const asset of selectedNode.data?.inputAssets ?? []) {
      if (!isRenderableAssetUrl(asset.url) || seen.has(asset.url)) continue;
      seen.add(asset.url);
      out.push({ role: 'input', asset });
    }
    for (const asset of selectedNode.data?.outputAssets ?? []) {
      if (!isRenderableAssetUrl(asset.url) || seen.has(asset.url)) continue;
      seen.add(asset.url);
      out.push({ role: 'output', asset });
    }
    return out;
  }, [selectedNode]);

  const templateModels = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    const add = (raw?: string) => {
      if (!raw) return;
      const label = formatModelLabel(raw, liveModels);
      if (!label || seen.has(label.toLowerCase())) return;
      seen.add(label.toLowerCase());
      out.push(label);
    };
    for (const m of preview.template.models ?? []) add(m);
    for (const n of laidOutNodes) add(n.data?.model);
    return out;
  }, [laidOutNodes, liveModels, preview.template.models]);

  return (
    <div className="otv-tpl-preview-shell" data-testid="template-preview-page">
      <LazyStyle id="react-flow-styles" css={reactFlowCss} />
      <LazyStyle id="template-preview-styles" css={templatePreviewCss} />

      <header className="otv-tpl-preview-header">
        <div className="otv-tpl-preview-header-left">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-testid="template-preview-back"
            onClick={onBack}
          >
            <RiArrowLeftLine size={14} aria-hidden="true" />
            {zh ? '返回' : 'Back'}
          </Button>
          <div className="otv-tpl-preview-title-wrap">
            <h1 className="otv-tpl-preview-title" title={preview.template.name}>
              {preview.template.name}
            </h1>
            <span className="otv-tpl-preview-badge" data-testid="template-preview-readonly-badge">
              <RiLockLine size={12} aria-hidden="true" />
              {zh ? '只读预览 · 免建项' : 'Read-Only · No Project Created'}
            </span>
            <span className="otv-tpl-preview-stats">
              {zh
                ? `${laidOutNodes.length} 个节点 · ${activeEdges.length} 条连线`
                : `${laidOutNodes.length} nodes · ${activeEdges.length} edges`}
            </span>
          </div>
        </div>

        <div className="otv-tpl-preview-header-right">
          <Button type="button" variant="secondary" size="sm" onClick={handleFitView}>
            <RiFocus3Line size={14} aria-hidden="true" />
            {zh ? '适应画布' : 'Fit View'}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            data-testid="template-preview-fork"
            disabled={forking || !canFork}
            loading={forking}
            title={
              !canFork
                ? (zh ? '当前工作区为只读权限，无法复制项目' : 'Read-only workspace cannot copy projects')
                : undefined
            }
            onClick={onFork}
          >
            <RiFileCopyLine size={14} aria-hidden="true" />
            {zh ? '复制项目' : 'Copy Project'}
          </Button>
        </div>
      </header>

      {preview.canvases.length > 1 && (
        <Tabs
          variant="text"
          size="mini"
          value={String(canvasIndex)}
          onValueChange={(value) => {
            setCanvasIndex(Number(value));
            setSelectedNodeId(null);
          }}
          className="shrink-0"
        >
          <TabsList className="otv-tpl-preview-tabs w-full" aria-label={zh ? '画布列表' : 'Template canvases'}>
            {preview.canvases.map((canvas, idx) => (
              <TabsTrigger
                key={canvas.id}
                value={String(idx)}
                className={`otv-tpl-preview-tab ${idx === canvasIndex ? 'active' : ''}`}
              >
                {canvas.name} ({canvas.nodes.length})
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}

      <div className="otv-tpl-preview-body">
        <div className="otv-tpl-preview-stage">
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            nodeTypes={PREVIEW_NODE_TYPES}
            edgeTypes={PREVIEW_EDGE_TYPES}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable
            panOnDrag
            zoomOnScroll
            minZoom={0.15}
            maxZoom={2}
            proOptions={{ hideAttribution: true }}
            onNodeClick={(_ev, node) => setSelectedNodeId(node.id)}
            onPaneClick={() => setSelectedNodeId(null)}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1} />
            <MiniMap pannable zoomable />
          </ReactFlow>

          <div className="otv-tpl-preview-floating-note">
            <RiEyeLine size={13} aria-hidden="true" />
            <span>
              {zh
                ? '点击任意节点查看完整提示词与参考连线，满意后点右上角「复制项目」开始编辑'
                : 'Click any node to inspect full prompts & references, then click Copy Project to edit'}
            </span>
          </div>
        </div>

        <aside className="otv-tpl-preview-inspector" data-testid="template-preview-inspector">
          {selectedNode ? (
            <>
              <div className="otv-tpl-preview-inspector-head">
                <h2 className="otv-tpl-preview-inspector-title">
                  {sanitizeTemplateNodeLabel(
                    selectedNode.data?.label,
                    nodeTypeTag(selectedNode.data?.nodeType || selectedNode.type),
                    Math.max(0, selectedIndex),
                  )}
                </h2>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={zh ? '返回模板概览' : 'Back to overview'}
                  icon={<RiCloseLine size={15} />}
                  onClick={() => setSelectedNodeId(null)}
                />
              </div>

              <div className="otv-tpl-preview-inspector-scroll">
                <div className="otv-tpl-preview-node-chips">
                  <span className="otv-tpl-preview-chip">
                    {nodeTypeTag(selectedNode.data?.nodeType || selectedNode.type)}
                  </span>
                  {selectedNode.data?.model && (
                    <span className="otv-tpl-preview-chip">
                      {formatModelLabel(selectedNode.data.model, liveModels)}
                    </span>
                  )}
                  {selectedNode.data?.aspectRatio && (
                    <span className="otv-tpl-preview-chip">{selectedNode.data.aspectRatio}</span>
                  )}
                  {selectedNode.data?.resolution && (
                    <span className="otv-tpl-preview-chip">{selectedNode.data.resolution}</span>
                  )}
                  {typeof selectedNode.data?.durationSec === 'number' && (
                    <span className="otv-tpl-preview-chip">{selectedNode.data.durationSec}s</span>
                  )}
                </div>

                {selectedNode.data?.prompt?.trim() && (
                  <section className="otv-tpl-preview-section">
                    <div className="otv-tpl-preview-section-head">
                      <span className="otv-tpl-preview-section-label">
                        {zh ? '节点提示词' : 'Node Prompt'}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        data-testid="template-preview-copy-prompt"
                        onClick={() =>
                          void copyText(
                            selectedNode.data.prompt ?? '',
                            `prompt:${selectedNode.id}`,
                            zh ? '已复制节点提示词' : 'Node prompt copied',
                          )
                        }
                      >
                        {copiedKey === `prompt:${selectedNode.id}` ? (
                          <RiCheckLine size={12} aria-hidden="true" />
                        ) : (
                          <RiFileCopyLine size={12} aria-hidden="true" />
                        )}
                        {copiedKey === `prompt:${selectedNode.id}`
                          ? (zh ? '已复制' : 'Copied')
                          : (zh ? '复制' : 'Copy')}
                      </Button>
                    </div>
                    <pre className="otv-tpl-preview-prompt-full" data-testid="template-preview-node-prompt-full">
                      {selectedNode.data.prompt.trim()}
                    </pre>
                  </section>
                )}

                {selectedNode.data?.dialogueText?.trim() && (
                  <section className="otv-tpl-preview-section">
                    <span className="otv-tpl-preview-section-label">{zh ? '台词 / 配音文案' : 'Dialogue'}</span>
                    <pre className="otv-tpl-preview-prompt-full">{selectedNode.data.dialogueText.trim()}</pre>
                  </section>
                )}

                {selectedNode.data?.outputText?.trim() && (
                  <section className="otv-tpl-preview-section">
                    <span className="otv-tpl-preview-section-label">{zh ? '参考文本输出' : 'Output Text'}</span>
                    <pre className="otv-tpl-preview-prompt-full">{selectedNode.data.outputText.trim()}</pre>
                  </section>
                )}

                {selectedAssets.length > 0 && (
                  <section className="otv-tpl-preview-section">
                    <span className="otv-tpl-preview-section-label">
                      {zh ? `参考与样例素材 (${selectedAssets.length})` : `Reference & Sample Media (${selectedAssets.length})`}
                    </span>
                    <div className="otv-tpl-preview-media-grid">
                      {selectedAssets.map(({ role, asset }) => {
                        const url = asset.url!;
                        const video = isVideoAsset(asset);
                        return (
                          <Button
                            key={`${role}-${url}`}
                            type="button"
                            variant="plain"
                            className="otv-tpl-preview-media-tile"
                            aria-label={asset.name || (zh ? '放大预览素材' : 'Inspect media')}
                            onClick={() =>
                              openMediaLightbox({
                                kind: video ? 'video' : 'image',
                                url,
                                title: asset.name || selectedNode.data?.label || preview.template.name,
                              })
                            }
                          >
                            {video ? (
                              <video src={url} muted playsInline preload="metadata" />
                            ) : (
                              <img src={url} alt={asset.name || ''} loading="lazy" />
                            )}
                          </Button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {(upstreamIds.size > 0 || downstreamIds.size > 0) && (
                  <section className="otv-tpl-preview-section">
                    <span className="otv-tpl-preview-section-label">
                      {zh ? '连线与参考关系' : 'Connections'}
                    </span>
                    {upstreamIds.size > 0 && (
                      <div className="otv-tpl-preview-links">
                        {[...upstreamIds].map((uid) => {
                          const target = nodesById.get(uid);
                          const idx = laidOutNodes.findIndex((n) => n.id === uid);
                          const title = target
                            ? sanitizeTemplateNodeLabel(target.data?.label, nodeTypeTag(target.type), Math.max(0, idx))
                            : uid;
                          return (
                            <Button
                              key={`up-${uid}`}
                              type="button"
                              variant="secondary"
                              size="xs"
                              onClick={() => focusNodeById(uid)}
                            >
                              {zh ? `上游：${title}` : `In: ${title}`}
                            </Button>
                          );
                        })}
                      </div>
                    )}
                    {downstreamIds.size > 0 && (
                      <div className="otv-tpl-preview-links">
                        {[...downstreamIds].map((did) => {
                          const target = nodesById.get(did);
                          const idx = laidOutNodes.findIndex((n) => n.id === did);
                          const title = target
                            ? sanitizeTemplateNodeLabel(target.data?.label, nodeTypeTag(target.type), Math.max(0, idx))
                            : did;
                          return (
                            <Button
                              key={`down-${did}`}
                              type="button"
                              variant="secondary"
                              size="xs"
                              onClick={() => focusNodeById(did)}
                            >
                              {zh ? `下游：${title}` : `Out: ${title}`}
                            </Button>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="otv-tpl-preview-inspector-head">
                <h2 className="otv-tpl-preview-inspector-title">
                  {zh ? '模板制作结构' : 'Template Blueprint'}
                </h2>
              </div>

              <div className="otv-tpl-preview-inspector-scroll">
                {preview.template.description && (
                  <section className="otv-tpl-preview-section">
                    <span className="otv-tpl-preview-section-label">{zh ? '模板简介' : 'Summary'}</span>
                    <p className="otv-tpl-preview-node-prompt" style={{ WebkitLineClamp: 'unset' }}>
                      {preview.template.description}
                    </p>
                  </section>
                )}

                {templateModels.length > 0 && (
                  <section className="otv-tpl-preview-section">
                    <span className="otv-tpl-preview-section-label">{zh ? '云端适配模型' : 'Cloud Models'}</span>
                    <div className="otv-tpl-preview-node-chips">
                      {templateModels.map((m) => (
                        <span key={m} className="otv-tpl-preview-chip">{m}</span>
                      ))}
                    </div>
                  </section>
                )}

                <section className="otv-tpl-preview-section">
                  <span className="otv-tpl-preview-section-label">
                    {zh ? `全部节点目录 (${laidOutNodes.length})` : `All Nodes (${laidOutNodes.length})`}
                  </span>
                  <div className="otv-tpl-preview-outline">
                    {laidOutNodes.map((node, idx) => {
                      const tag = nodeTypeTag(node.data?.nodeType || node.type);
                      const label = sanitizeTemplateNodeLabel(node.data?.label, tag, idx);
                      return (
                        <Button
                          key={node.id}
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="otv-tpl-preview-outline-item"
                          onClick={() => focusNodeById(node.id)}
                        >
                          <span>{`${String(idx + 1).padStart(2, '0')} · ${label}`}</span>
                          <span className="otv-tpl-preview-chip">{tag}</span>
                        </Button>
                      );
                    })}
                  </div>
                </section>
              </div>
            </>
          )}
        </aside>
      </div>

      <MediaLightbox />
    </div>
  );
}

export interface TemplatePreviewCanvasProps {
  preview: TemplatePreviewResponse;
  forking: boolean;
  canFork: boolean;
  onBack: () => void;
  onFork: () => void;
}

export function TemplatePreviewCanvas(props: TemplatePreviewCanvasProps) {
  return (
    <ReactFlowProvider>
      <TemplatePreviewCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
