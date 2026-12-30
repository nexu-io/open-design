import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, BackgroundVariant, Handle, Panel, Position, ReactFlow, ReactFlowProvider,
  useReactFlow, useViewport, type Node, type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Button } from 'open-design-ui/button';
import {
  RiAddLine, RiArtboardLine, RiChatNewLine, RiExpandDiagonalLine, RiFocus3Line, RiImageLine,
  RiLoader4Line, RiMusic2Line, RiNodeTree, RiSubtractLine, RiVideoLine,
} from 'open-design-ui/icons';
import { computeCompactAutoLayout } from '../../../packages/opentv-shared/canvas-graph';
import type { AgentCanvasLayout } from '../../../shared/agent-canvas';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { SuperAgentChat, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { SUPER_AGENT_API } from '../../../shared/super-agent-shell';
import { useI18n } from '../i18n/I18n';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { normalizeMediaUrl, resolveArtifactMediaUrl } from './MediaPreviewLightbox';
import { resolveMotionExportPlayUrl } from './motionExportUrls';
import { agentCanvasGraph, type CanvasMedia } from './agentCanvasGraph';
import type { CanvasFocusProps } from './canvasSession';
import './agentCanvas.css';

type Props = CanvasFocusProps & {
  chat: SuperAgentChat;
  layout: AgentCanvasLayout;
  active: boolean;
  onSave: (layout: AgentCanvasLayout) => Promise<void>;
  onAttach: (items: SuperAgentResourceAttachment[]) => void;
  onOpen: (id: string) => void;
};

type MediaNode = Node<{ item: CanvasMedia; open: Props['onOpen']; active: boolean }, 'media'>;

function mediaUrl({ artifact, resource }: CanvasMedia) {
  if (artifact?.kind === 'motion-export') return resolveMotionExportPlayUrl(artifact, getCachedCloudDisklessMode());
  if (artifact?.kind === 'workspace-file') return normalizeMediaUrl(artifact.url || artifact.previewUrl || artifact.downloadUrl);
  if (artifact) return resolveArtifactMediaUrl(artifact);
  if (resource?.kind === 'file' && resource.rootKey === 'upload') {
    return normalizeMediaUrl(SUPER_AGENT_API + '/uploads/' + encodeURIComponent(resource.id));
  }
  return normalizeMediaUrl(resource?.previewUrl || (resource?.versionId && assetMediaUrl(resource.id, resource.versionId)));
}

function CanvasCard({ data }: NodeProps<MediaNode>) {
  const { t } = useI18n();
  const { item, open, active } = data;
  const { job, artifact, type, title } = item;
  const url = mediaUrl(item);
  const [failed, setFailed] = useState<string>();
  const Icon = type === 'image' ? RiImageLine : type === 'video' ? RiVideoLine : RiMusic2Line;
  const player = useRef<HTMLMediaElement | null>(null);
  useEffect(() => { if (!active) player.current?.pause(); }, [active]);
  return (
    <div className="om-agent-node">
      <Handle type="target" position={Position.Left} />
      <header>
        <Icon size={16} /><span title={title}>{title}</span>
        {artifact && <Button variant="plain" size="xs" className="nodrag" aria-label={t('Preview')}
          onClick={() => open(artifact.id)}><RiExpandDiagonalLine size={16} /></Button>}
      </header>
      <div className="om-agent-node-preview">
        {job && job.state !== 'failed' ? (
          <div role="status"><RiLoader4Line className="om-agent-spinner" size={20} />
            {t('Generating media assets…')} {job.progress ? Math.round(job.progress) + '%' : ''}
          </div>
        ) : !url || url === failed ? (
          <span>{job?.errorSummary || t('Preview unavailable')}</span>
        ) : type === 'image' ? (
          <img alt={title} draggable={false} src={url} onError={() => setFailed(url)} />
        ) : type === 'audio' ? (
          <audio className="nodrag nowheel" ref={el => { player.current = el; }} controls preload="metadata" src={url} onError={() => setFailed(url)} />
        ) : (
          <video className="nodrag nowheel" ref={el => { player.current = el; }} controls playsInline preload="metadata" src={url} onError={() => setFailed(url)} />
        )}
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = { media: CanvasCard };
const fitPadding = { top: '24px', bottom: '82px', x: '8%' } as const;

function CanvasView({ active, chat, layout, onAttach, onOpen, onSave, focus, onFocusResult }: Props) {
  const { t } = useI18n();
  const { fitView, zoomIn, zoomOut } = useReactFlow<MediaNode>();
  const { zoom } = useViewport();
  const [edits, setEdits] = useState<AgentCanvasLayout | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const saving = useRef(Promise.resolve());
  const current = edits ?? layout;
  const graph = useMemo(() => agentCanvasGraph(chat, current), [chat, current]);
  const [selection, setSelection] = useState<string[]>([]);
  const [drag, setDrag] = useState(new Map<string, { x: number; y: number }>());
  const [selectedEdge, setSelectedEdge] = useState('');
  const targets = selection.flatMap(id => graph.media.get(id)?.resource ?? []);
  const nodes: MediaNode[] = graph.nodes.map(node => ({
    id: node.id, type: 'media', position: drag.get(node.id) ?? node.position, selected: selection.includes(node.id), deletable: false,
    width: node.width, height: node.height, data: { item: graph.media.get(node.id)!, open: onOpen, active },
  }));
  const lastFitCount = useRef(0);
  const [fitAfterLayout, setFitAfterLayout] = useState(false);
  useEffect(() => {
    if (!nodes.length) lastFitCount.current = 0;
    if (!active || !nodes.length || (lastFitCount.current === nodes.length && !fitAfterLayout)) return;
    const frame = requestAnimationFrame(() => {
      void fitView({ padding: fitPadding, maxZoom: 1 });
      lastFitCount.current = nodes.length;
      setFitAfterLayout(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [active, nodes.length, fitView, fitAfterLayout]);

  const focusNode = focus && graph.byArtifact.get(focus.artifactId);
  const focusResult = useRef(onFocusResult);
  focusResult.current = onFocusResult;
  useEffect(() => {
    if (!active || !focus) return;
    const frame = requestAnimationFrame(() => {
      if (focusNode) {
        setSelection([focusNode]);
        void fitView({ nodes: [{ id: focusNode }], padding: fitPadding, maxZoom: 1.25, duration: 300 });
      }
      focusResult.current?.(focus.nonce, Boolean(focusNode));
    });
    return () => cancelAnimationFrame(frame);
  }, [active, focus, focusNode, fitView]);

  function commit(next: AgentCanvasLayout) {
    setEdits(next);
    setSaveFailed(false);
    const request = saving.current.then(() => onSave(next));
    saving.current = request.catch(() => {});
    const last = saving.current;
    void request.then(() => {
      if (last === saving.current) setSaveFailed(false);
    }, () => {
      if (last === saving.current) setSaveFailed(true);
    });
  }
  function arrange() {
    const ordered = computeCompactAutoLayout(graph.nodes, graph.edges, {});
    commit({ ...current, positions: ordered.map(node => ({ id: node.id, ...node.position })) });
    setFitAfterLayout(true);
  }

  return (
    <ReactFlow<MediaNode>
      className="om-agent-flow" nodes={nodes} nodeTypes={nodeTypes}
      edges={graph.edges.map(edge => ({ ...edge, selected: edge.id === selectedEdge, deletable: Boolean(edge.animated) }))}
      minZoom={0.12} maxZoom={2.5}
      onNodesChange={changes => {
        const moved = changes.filter(change => change.type === 'position' && change.dragging);
        if (moved.length) setDrag(previous => {
          const next = new Map(previous);
          for (const move of moved) if (move.type === 'position' && move.position) next.set(move.id, move.position);
          return next;
        });
        if (changes.some(change => change.type === 'select')) setSelection(previous => {
          const next = new Set(previous);
          for (const change of changes) if (change.type === 'select') {
            if (change.selected) next.add(change.id);
            else next.delete(change.id);
          }
          return [...next];
        });
      }}
      onNodeDragStop={(_, node, group) => {
        const positions = new Map(graph.nodes.map(n => [n.id, { id: n.id, ...n.position }]));
        for (const moved of group.length ? group : [node]) positions.set(moved.id, { id: moved.id, ...moved.position });
        setDrag(new Map());
        commit({ ...current, positions: [...positions.values()] });
      }}
      onConnect={({ source, target }) => {
        if (source === target || graph.edges.some(e => e.source === source && e.target === target)) return;
        commit({ ...current, edges: [...current.edges, { source, target }] });
      }}
      onEdgesChange={changes => {
        for (const change of changes) {
          if (change.type === 'select') setSelectedEdge(change.selected ? change.id : '');
          if (change.type === 'remove') {
            const removed = graph.edges.find(e => e.id === change.id);
            if (removed?.animated) commit({ ...current, edges: current.edges.filter(e => e.source !== removed.source || e.target !== removed.target) });
          }
        }
      }}
      onNodeClick={(event, node) => {
        if (event.button !== 0 || event.detail > 1 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.target instanceof Element && event.target.closest('button, video, audio, .react-flow__handle')) return;
        const resource = node.data.item.resource;
        if (resource) onAttach([resource]);
      }}
      onNodeDoubleClick={(_, node) => {
        const artifact = node.data.item.artifact;
        if (artifact) onOpen(artifact.id);
      }}
    >
      <Background variant={BackgroundVariant.Dots} gap={22} size={1.15} color="var(--motion-border)" />
      {!nodes.length && <div className="om-agent-canvas-empty">
        <RiArtboardLine size={34} />
        <span>{t('Generated images, videos and audio will appear here.')}</span>
      </div>}
      {saveFailed && <Panel position="top-right"><Button size="sm" onClick={() => commit(current)}>{t('Retry save')}</Button></Panel>}
      <Panel position="bottom-center" className="om-agent-canvas-tools">
        <Button variant="plain" aria-label={t('Zoom out')} onClick={() => void zoomOut()}><RiSubtractLine size={16} /></Button>
        <span>{Math.round(zoom * 100)}%</span>
        <Button variant="plain" aria-label={t('Zoom in')} onClick={() => void zoomIn()}><RiAddLine size={16} /></Button>
        <Button variant="plain" aria-label={t('Fit view')} title={t('Fit view')} onClick={() => void fitView({ padding: fitPadding, duration: 200 })}><RiFocus3Line size={17} /></Button>
        <Button variant="plain" aria-label={t('Auto layout')} title={t('Auto layout')} disabled={!nodes.length} onClick={arrange}><RiNodeTree size={17} /></Button>
        {targets.length > 0 && <Button size="sm" onClick={() => { onAttach(targets); setSelection([]); }}>
          <RiChatNewLine size={15} />{t('Attach to chat')} · {targets.length}
        </Button>}
      </Panel>
    </ReactFlow>
  );
}

export default function AgentCanvas(props: Props) {
  return <ReactFlowProvider><CanvasView {...props} /></ReactFlowProvider>;
}
