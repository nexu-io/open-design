import { useEffect, useState } from 'react';
import { Controls, Position, ReactFlow } from '@xyflow/react';
import reactFlowCss from '@xyflow/react/dist/style.css?inline';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import RiArrowGoBackLine from 'open-design-ui/icons/arrow-go-back-line';
import RiLockLine from 'open-design-ui/icons/lock-line';
import { getInteractivePlayerCopy } from '@/i18n/interactive-player';
import { getSpoilerSafeTree } from '@shared/interactive-engine';
import type { InteractiveStoryDocument, PlaySessionState } from '@shared/interactive-types';
import { storyMediaUrl } from '@/api/interactive';
import { LazyStyle } from '../common/LazyStyle';

export interface PlayerStoryTreeModalProps {
  open: boolean;
  story: InteractiveStoryDocument;
  session: PlaySessionState;
  authorRevealAll?: boolean;
  onRewind: (nodeId: string) => void;
  onRewindLastChoice: () => void;
  onClose: () => void;
  locale: 'zh-CN' | 'en-US';
}

export function PlayerStoryTreeModal({
  open, story, session, authorRevealAll, onRewind, onRewindLastChoice, onClose, locale,
}: PlayerStoryTreeModalProps) {
  const [ready, setReady] = useState(false);
  const [playerView, setPlayerView] = useState(false);
  const copy = getInteractivePlayerCopy(locale);
  const reveal = authorRevealAll && !playerView;
  useEffect(() => {
    if (!open) {
      setReady(false);
      return;
    }
    const frame = window.requestAnimationFrame(() => setReady(true));
    return () => window.cancelAnimationFrame(frame);
  }, [open]);
  if (!open) return null;

  const progress = getSpoilerSafeTree(story, session);
  const tree = reveal ? getSpoilerSafeTree(story, {
    ...session, unlockedNodeIds: story.nodes.map(node => node.id),
  }) : progress;
  const roles = copy.roles;
  const ids = new Map(tree.nodes.map((node, index) => [node.nodeId, `scene-${index}`]));
  const nodes = tree.nodes.map(node => ({
    id: ids.get(node.nodeId)!,
    position: node.position,
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    style: { padding: 0, width: 200, border: 'none', background: 'transparent', boxShadow: 'none', borderRadius: 'var(--otv-radius-md)' },
    data: {
      label: node.visibility !== 'unlocked' ? (
        <Button disabled variant="secondary" className="otv-ig-tree-locked" data-testid="player-tree-locked"
          icon={<RiLockLine />}>{copy.lockedScene}</Button>
      ) : (
        <Button className="otv-ig-tree-node" variant="outline"
          data-testid={`player-tree-node-${node.nodeId}`} aria-current={node.isCurrent ? 'step' : undefined}
          onClick={() => { onRewind(node.nodeId); onClose(); }}>
          {node.posterUrl && <img src={storyMediaUrl(story.projectId, undefined, node.posterUrl) || node.posterUrl} alt="" />}
          <small>{node.code} · {roles[node.role]} {node.isCurrent && copy.playingNow}</small>
          <strong>{node.title}</strong>
        </Button>
      ),
    },
  }));
  const edges = tree.edges.map(({ source, target, locked }, index) => ({
    id: `edge-${index}`, source: ids.get(source)!, target: ids.get(target)!,
    style: { stroke: 'var(--otv-text-2)', strokeDasharray: locked ? '5 5' : undefined },
  }));
  return (
    <Modal
      open={open}
      title={copy.storyTree}
      labels={{ close: copy.close }}
      footer={null}
      className="otv-od-modal-flex otv-ig-tree-modal"
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <div className="otv-ig-tree-content" data-testid="player-tree-modal">
        <header className="otv-ig-toolbar" style={{ display: 'flex', gap: 'var(--od-space-10)', flexWrap: 'wrap', alignItems: 'center' }}>
          <strong style={{ marginInlineEnd: 'auto' }}>
            {copy.progress(progress)}
          </strong>
          {authorRevealAll && <Button size="sm" variant="outline" data-testid="tree-toggle-view"
            onClick={() => setPlayerView(!playerView)}>{reveal ? copy.playerView : copy.fullTree}</Button>}
          <Button icon={<RiArrowGoBackLine />} disabled={!session.lastChoiceNodeId} data-testid="tree-rewind-last-choice"
            onClick={() => { onRewindLastChoice(); onClose(); }}>{copy.lastChoice}</Button>
        </header>
        <progress style={{ marginBlock: 'var(--od-space-12)' }} max={100} value={progress.unlockPercent} />
        <div className="otv-ig-tree-graph" style={{ height: 'min(58dvh, 560px)' }}>
          <LazyStyle id="react-flow" css={reactFlowCss} />
          {ready && <ReactFlow key={reveal ? 'author' : 'player'} nodes={nodes} edges={edges} fitView fitViewOptions={{ padding: 0.06, maxZoom: 1.1 }} minZoom={0.1}
            proOptions={{ hideAttribution: true }}
            nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} nodesFocusable={false}
            edgesFocusable={false} deleteKeyCode={null}>
            <Controls showInteractive={false} />
          </ReactFlow>}
        </div>
      </div>
    </Modal>
  );
}
