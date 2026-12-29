import { getInteractiveStudioCopy } from '@/i18n/interactive-studio';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, Handle, MarkerType, MiniMap, Panel, Position, ReactFlow, ReactFlowProvider,
  useReactFlow, useUpdateNodeInternals, type Connection, type Edge, type Node, type NodeProps,
} from '@xyflow/react';
import reactFlowCss from '@xyflow/react/dist/style.css?inline';
import { Badge } from 'open-design-ui/badge';
import { Button } from 'open-design-ui/button';
import { Divider } from 'open-design-ui/divider';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiExpandDiagonalLine from 'open-design-ui/icons/expand-diagonal-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiFlagLine from 'open-design-ui/icons/flag-line';
import RiGitBranchLine from 'open-design-ui/icons/git-branch-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiLayoutGridLine from 'open-design-ui/icons/layout-grid-line';
import RiLink from 'open-design-ui/icons/link';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiSubtractLine from 'open-design-ui/icons/subtract-line';
import { autoLayoutStoryNodes, getStoryEdges, getStoryNodeProductionStage } from '@shared/interactive-engine';
import type { InteractiveStoryDocument, StoryNode, ValidationReport } from '@shared/interactive-types';
import { storyMediaUrl } from '@/api/interactive';
import { LazyStyle } from '../common/LazyStyle';

export interface StoryGraphCanvasProps {
  story: InteractiveStoryDocument;
  validation: ValidationReport | null;
  selectedNodeId: string | null;
  activePlayNodeId?: string | null;
  onSelectNode: (nodeId: string | null) => void;
  onChangeStory: (next: InteractiveStoryDocument) => void;
  onPlayFromNode?: (nodeId: string) => void;
  onProduceNode?: (nodeId: string) => void;
  generatingNodeId?: string | null;
  locale: 'zh-CN' | 'en-US';
}

type Card = Node<{
  scene: StoryNode;
  poster: string;
  entry: boolean;
  playing: boolean;
  graphCopy: ReturnType<typeof getInteractiveStudioCopy>['graph'];
  errors: number;
  warnings: number;
  play: StoryGraphCanvasProps['onPlayFromNode'];
  produce: StoryGraphCanvasProps['onProduceNode'];
  generating: boolean;
}, 'scene'>;

function SceneCard({ id, data, selected }: NodeProps<Card>) {
  const { scene, entry, playing, graphCopy, errors, warnings, play, produce, generating } = data;
  const updateHandles = useUpdateNodeInternals();
  const handles = JSON.stringify([scene.role, ...scene.choices.map(choice => choice.id)]);
  const previousHandles = useRef(handles);
  useEffect(() => {
    if (handles !== previousHandles.current) updateHandles(id);
    previousHandles.current = handles;
  }, [id, handles, updateHandles]);
  const roles = graphCopy.roles;
  const effects = [
    ...scene.choices.flatMap(choice => choice.effects ?? []),
    ...scene.events.flatMap(event => [
      ...event.effects ?? [], ...event.hotspot?.effects ?? [], ...event.qte?.successEffects ?? [],
      ...event.qte?.failEffects ?? [], ...event.branches?.flatMap(branch => branch.effects ?? []) ?? [],
    ]),
  ];
  const playText = graphCopy.playHere;
  const stage = getStoryNodeProductionStage(scene);
  const stages = graphCopy.stages;
  const mode = scene.branchInteraction?.mode;
  const modes = graphCopy.modes;
  const linked = graphCopy.linked;
  const VideoIcon = scene.media.kind === 'video' ? RiFilmLine : RiImageLine;
  return (
    <article className="otv-ig-scene" data-role={scene.role} data-selected={selected} data-playing={playing}
      data-testid={`story-node-${id}`}>
      <Handle type="target" position={Position.Left} />
      <header>
        <span className="otv-ig-chip">{entry ? graphCopy.entry : roles[scene.role]}</span>
        <span className="otv-ig-ellipsis">{scene.code}</span>
        {playing && <RiPlayLine size={16} />}
        {!!(errors || warnings) && <Badge size="sm" variant={errors ? 'danger' : 'warning'} count={errors || warnings}
          label={graphCopy.issueCounts(errors, warnings)} />}
      </header>
      <div className="otv-ig-thumb">
        {data.poster ? <img loading="lazy" alt="" src={data.poster} /> : <VideoIcon size={28} />}
        {scene.media.sourceCanvasNodeId && <span role="img" aria-label={linked} title={linked} style={{ top: 'var(--od-space-6)', bottom: 'auto' }}>
          <RiLink size={14} />
        </span>}
        <span><VideoIcon size={14} />{scene.media.durationMs / 1000}s</span>
        <span style={{ left: 'var(--od-space-6)', right: 'auto' }} data-stage={stage}>
          {generating ? graphCopy.generating : stages[stage]}
        </span>
        <div style={{ position: 'absolute', display: 'flex', gap: 'var(--od-space-6)' }}>
          {play && <Button className="otv-ig-scene-play nodrag nopan" size="xs" icon={produce ? undefined : <RiPlayLine />}
            onClick={event => { event.stopPropagation(); play(id); }}>{playText}</Button>}
          {produce && <Button className="otv-ig-scene-play nodrag nopan" size="xs" variant="secondary"
            onClick={event => { event.stopPropagation(); produce(id); }}>{graphCopy.produce}</Button>}
        </div>
      </div>
      <strong className="otv-ig-ellipsis" title={scene.title}>{scene.title || roles[scene.role]}</strong>
      <span className="otv-ig-ellipsis">{scene.dialogue || scene.summary || scene.ending?.summary || '—'}</span>
      <footer style={{ flexWrap: 'wrap' }}>
        <RiGitBranchLine size={14} />{scene.choices.length} {graphCopy.choices}
        {!!scene.choices.length && mode && mode !== 'drama_buttons' && <span className="otv-ig-chip">{modes[mode]}</span>}
        {!!effects.length && <span className="otv-ig-chip">{graphCopy.effects} × {effects.length}</span>}
      </footer>
      {scene.role !== 'ending' && <>
        {scene.choices.map((choice, index) => (
          <Handle type="source" key={choice.id} id={`choice:${choice.id}`} position={Position.Right}
            title={choice.label} style={{ top: `${100 * (index + 1) / (scene.choices.length + 2)}%` }} />
        ))}
        <Handle type="source" position={Position.Right} id="next"
          title={scene.choices.length ? graphCopy.newChoice : graphCopy.nextScene}
          style={{ top: `${100 * (scene.choices.length + 1) / (scene.choices.length + 2)}%` }} />
      </>}
    </article>
  );
}

const nodeTypes = { scene: SceneCard };
const fitOptions = { padding: 0.18, maxZoom: 1 };

function graphEdges(story: InteractiveStoryDocument, validation: ValidationReport | null, graphCopy: Card['data']['graphCopy']) {
  const ids = new Set(story.nodes.map(node => node.id));
  const diagnostics = new Map<string, ValidationReport['edgeDiagnostics']>();
  for (const diagnostic of validation?.edgeDiagnostics ?? []) {
    const items = diagnostics.get(diagnostic.sourceNodeId) ?? [];
    items.push(diagnostic);
    diagnostics.set(diagnostic.sourceNodeId, items);
  }
  const names = graphCopy.edgeNames;
  const edges: Edge[] = [];
  const missing: Node[] = [];
  for (const node of story.nodes) {
    if (node.role === 'ending') continue;
    const reports = diagnostics.get(node.id) ?? [];
    let missingCount = 0;
    getStoryEdges(node).forEach((link, index) => {
      const match = reports.findIndex(report => report.kind === link.kind && report.targetNodeId === link.targetNodeId);
      const report = match < 0 ? undefined : reports.splice(match, 1)[0];
      const id = `${node.id}:${index}`;
      const broken = !ids.has(link.targetNodeId);
      const target = broken ? `missing:${id}` : link.targetNodeId;
      if (broken) {
        missing.push({
          id: target, type: 'output', sourcePosition: Position.Right, targetPosition: Position.Left,
          position: { x: node.position.x + 326, y: node.position.y + 50 * missingCount++ - 48 },
          className: 'otv-ig-missing', data: { label: graphCopy.unlinked, owner: node.id },
          draggable: false, connectable: false, selectable: false,
        });
      }
      const hidden = link.kind !== 'sequential' && link.kind !== 'choice';
      const status = broken ? 'error' : report?.status ?? (hidden ? 'hidden' : 'valid');
      const stroke = status === 'error' ? 'var(--otv-danger)' : status === 'hidden' ? 'var(--otv-cyan)' : 'var(--otv-text-2)';
      const text = link.kind === 'choice' ? link.label || names.choice
        : [names[link.kind], link.eventId && !link.kind.startsWith('qte') && link.label].filter(Boolean).join(' · ');
      const label = `${status === 'error' ? '! ' : status === 'hidden' ? '⚡︎ ' : ''}${text}`;
      edges.push({
        id, source: node.id, target, sourceHandle: link.choiceId ? `choice:${link.choiceId}` : 'next',
        type: 'default', className: `otv-ig-edge-${status}`, ariaLabel: report?.reason || label,
        label: label.length > 20 ? `${label.slice(0, 19)}…` : label,
        style: { stroke, strokeWidth: 2, strokeDasharray: status === 'valid' ? undefined : '6 5' },
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke },
        labelStyle: { fill: status === 'valid' ? 'var(--otv-text-1)' : stroke, fontWeight: 600 },
        labelBgStyle: { fill: 'var(--otv-surface-1)', stroke }, labelBgPadding: [6, 4], labelBgBorderRadius: 6,
      });
    });
  }
  return { edges, missing };
}

function Graph({ story, validation, selectedNodeId, activePlayNodeId, onSelectNode, onChangeStory,
  onPlayFromNode, onProduceNode, generatingNodeId, locale }: StoryGraphCanvasProps) {
  const { graph: graphCopy } = getInteractiveStudioCopy(locale);
  const flow = useReactFlow();
  const graph = useRef<HTMLDivElement>(null);
  const lastSelection = useRef(selectedNodeId);
  const [sizes, setSizes] = useState(new Map<string, Node['measured']>());
  const [drag, setDrag] = useState<Node | null>(null);
  const { edges, missing } = useMemo(() => graphEdges(story, validation, graphCopy), [story, validation, graphCopy]);
  const nodes = useMemo(() => story.nodes.map((scene): Card => {
    const issues = validation?.issues.filter(issue => issue.nodeId === scene.id) ?? [];
    const media = scene.media;
    const poster = storyMediaUrl(story.projectId, media.posterPath, media.posterUrl)
      || (media.kind !== 'video' ? storyMediaUrl(story.projectId, media.assetPath, media.url) : '');
    return {
      id: scene.id, position: scene.position, type: 'scene', selected: selectedNodeId === scene.id, measured: sizes.get(scene.id),
      data: {
        scene, graphCopy, poster, play: onPlayFromNode, entry: scene.id === story.startNodeId, playing: scene.id === activePlayNodeId,
        produce: onProduceNode, generating: generatingNodeId === scene.id,
        errors: issues.filter(issue => issue.severity === 'error').length,
        warnings: issues.filter(issue => issue.severity === 'warning').length,
      },
    };
  }), [story, validation, selectedNodeId, activePlayNodeId, graphCopy, onPlayFromNode, onProduceNode, generatingNodeId, sizes]);

  useEffect(() => {
    const element = graph.current;
    if (!element || !flow.viewportInitialized) return;
    let width = element.clientWidth;
    let height = element.clientHeight;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width && element.clientHeight === height) return;
      width = element.clientWidth;
      height = element.clientHeight;
      if (width && height) void flow.fitView(fitOptions);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [flow]);

  useEffect(() => {
    if (lastSelection.current === selectedNodeId) return;
    lastSelection.current = selectedNodeId;
    if (!selectedNodeId || !flow.viewportInitialized || !graph.current) return;
    const node = flow.getNode(selectedNodeId);
    if (!node) return;
    const { width, height } = flow.getNodesBounds([node]);
    const point = flow.flowToScreenPosition(node.position);
    const end = flow.flowToScreenPosition({ x: node.position.x + width, y: node.position.y + height });
    const bounds = graph.current.getBoundingClientRect();
    if (point.x < bounds.left || point.y < bounds.top || end.x > bounds.right || end.y > bounds.bottom) {
      void flow.setCenter(node.position.x + width / 2, node.position.y + height / 2, { zoom: flow.getZoom(), duration: 220 });
    }
  }, [selectedNodeId, flow]);

  function update(id: string, patch: Partial<StoryNode>) {
    onChangeStory({ ...story, nodes: story.nodes.map(node => node.id === id ? { ...node, ...patch } : node) });
  }

  function connect({ source, target, sourceHandle }: Connection) {
    const node = story.nodes.find(item => item.id === source);
    if (!node || node.role === 'ending' || !story.nodes.some(item => item.id === target)) return;
    if (!node.choices.length) {
      update(source, { nextNodeId: target });
    } else {
      const choice = node.choices.find(item => `choice:${item.id}` === sourceHandle)
        ?? node.choices.find(item => !item.targetNodeId);
      const choices = choice ? node.choices.map(item => item === choice ? { ...item, targetNodeId: target } : item)
        : [...node.choices, { id: crypto.randomUUID(), label: `${graphCopy.choice} ${node.choices.length + 1}`, targetNodeId: target }];
      update(source, { choices });
    }
    onSelectNode(source);
  }

  function add(ending: boolean) {
    const id = crypto.randomUUID();
    const anchor = story.nodes.find(node => node.id === selectedNodeId) ?? story.nodes.at(-1);
    const position = { x: anchor ? anchor.position.x + 380 : 0, y: anchor?.position.y ?? 0 };
    while (story.nodes.some(node => Math.abs(node.position.x - position.x) < 240 && Math.abs(node.position.y - position.y) < 230)) {
      position.y += 260;
    }
    let number = story.nodes.length + 1;
    const code = () => `N${String(number).padStart(2, '0')}`;
    while (story.nodes.some(node => node.code === code())) number++;
    const title = ending ? graphCopy.newEnding : graphCopy.newScene;
    const scene: StoryNode = {
      id, code: code(), title, position, role: ending ? 'ending' : 'main', choices: [], events: [],
      media: { kind: 'placeholder', durationMs: 5000 },
      ending: ending ? { id: crypto.randomUUID(), title, kind: 'neutral' } : undefined,
    };
    const startNodeId = story.nodes.some(node => node.id === story.startNodeId) ? story.startNodeId : id;
    onChangeStory({ ...story, startNodeId, nodes: [...story.nodes, scene] });
    onSelectNode(id);
    void flow.setCenter(position.x + 110, position.y + 105, { zoom: flow.getZoom(), duration: 220 });
  }

  const fit = () => flow.fitView({ ...fitOptions, duration: 240 });
  const tools = [
    { label: graphCopy.autoLayout, icon: <RiLayoutGridLine />, action: () => {
      onChangeStory({ ...story, nodes: autoLayoutStoryNodes(story.nodes, story.startNodeId) });
      requestAnimationFrame(fit);
    } },
    { label: graphCopy.fit, icon: <RiExpandDiagonalLine />, action: fit },
    { label: graphCopy.zoomOut, icon: <RiSubtractLine />, action: () => flow.zoomOut() },
    { label: graphCopy.zoomIn, icon: <RiAddLine />, action: () => flow.zoomIn() },
  ];
  return (
    <div className="otv-ig-graph" ref={graph} data-testid="story-graph">
      <LazyStyle id="react-flow" css={reactFlowCss} />
      <ReactFlow<Node> nodes={[...nodes.map(node => drag?.id === node.id ? { ...node, position: drag.position } : node),
        ...missing.map(node => ({ ...node, measured: sizes.get(node.id) }))]}
        nodeTypes={nodeTypes} edges={edges} onConnect={connect} fitView fitViewOptions={fitOptions} minZoom={0.1}
        proOptions={{ hideAttribution: true }}
        deleteKeyCode={null} multiSelectionKeyCode={null} edgesReconnectable={false}
        onNodesChange={changes => {
          const dimensions = changes.filter(change => change.type === 'dimensions');
          if (dimensions.length) setSizes(previous => {
            const next = new Map(previous);
            for (const change of dimensions) next.set(change.id, change.dimensions);
            return next;
          });
        }}
        onNodeClick={(_, node) => onSelectNode(node.type === 'output' ? String(node.data.owner) : node.id)}
        onPaneClick={() => onSelectNode(null)}
        onNodeDragStart={(_, node) => onSelectNode(node.id)}
        onNodeDrag={(_, node) => setDrag(node)}
        onNodeDragStop={(_, node) => { setDrag(null); update(node.id, { position: node.position }); }}>
        <Background gap={20} size={1.3} color="var(--otv-dot-color)" />
        <MiniMap pannable zoomable position="top-left" nodeColor={node => node.selected ? 'var(--otv-accent)' : 'var(--otv-edge-stroke)'}
          bgColor="var(--otv-surface-1)" maskColor="var(--otv-dot-color)" />
        <Panel position="bottom-center" className="otv-ig-tools">
          <Button size="xs" icon={<RiAddLine />} onClick={() => add(false)}>{graphCopy.addScene}</Button>
          <Button size="xs" variant="secondary" icon={<RiFlagLine />} onClick={() => add(true)}>{graphCopy.addEnding}</Button>
          <Divider orientation="vertical" />
          {tools.map(tool => <Button key={tool.label} aria-label={tool.label} title={tool.label} icon={tool.icon}
            size="xs" variant="ghost" onClick={tool.action} />)}
        </Panel>
      </ReactFlow>
    </div>
  );
}

export function StoryGraphCanvas(props: StoryGraphCanvasProps) {
  return <ReactFlowProvider key={props.story.id}><Graph {...props} /></ReactFlowProvider>;
}
