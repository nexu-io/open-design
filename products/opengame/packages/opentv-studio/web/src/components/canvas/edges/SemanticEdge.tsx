import React, { useState } from 'react';
import {
  BaseEdge,
  EdgeLabelRenderer,
  Position,
  getBezierPath,
  useInternalNode,
  type EdgeProps,
} from '@xyflow/react';
import RiAlertLine from 'open-design-ui/icons/alert-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import { cn } from 'open-design-ui/cn';
import { Button } from 'open-design-ui/button';
import type { PortChannel } from '@shared/canvas-ports';

export interface SemanticEdgeData extends Record<string, unknown> {
  channel?: PortChannel;
  semanticLabel?: string;
  flowing?: boolean;
  warningTone?: 'danger';
  warningLabel?: string;
  warningTooltip?: string;
  disconnectLabel?: string;
  onDelete?: (edgeId: string) => void;
}

export interface HandleBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NodeDimensions {
  width?: number;
  height?: number;
}

export interface EdgeAnchorGeometry {
  cardSource: { x: number; y: number };
  handleSource: { x: number; y: number };
  bezierSource: { x: number; y: number };
  bezierTarget: { x: number; y: number };
  handleTarget: { x: number; y: number };
  cardTarget: { x: number; y: number };
}

const DEFAULT_HANDLE_SIZE = 16;
const DEFAULT_HANDLE_OUTSET = 13;

export function anchorToHandleCenter(
  x: number,
  y: number,
  position: Position,
  halfWidth: number,
  halfHeight: number,
): { x: number; y: number } {
  switch (position) {
    case Position.Right:
      return { x: x - halfWidth, y };
    case Position.Left:
      return { x: x + halfWidth, y };
    case Position.Bottom:
      return { x, y: y - halfHeight };
    case Position.Top:
      return { x, y: y + halfHeight };
    default:
      return { x, y };
  }
}

function getCardBorderPoint(
  handleCenter: { x: number; y: number },
  position: Position,
  handle?: HandleBox,
  nodeSize?: NodeDimensions,
): { x: number; y: number } {
  switch (position) {
    case Position.Right: {
      const outset =
        handle && nodeSize?.width
          ? Math.max(0, handle.x + handle.width / 2 - nodeSize.width)
          : DEFAULT_HANDLE_OUTSET;
      return { x: handleCenter.x - outset, y: handleCenter.y };
    }
    case Position.Left: {
      const outset = handle
        ? Math.max(0, -(handle.x + handle.width / 2))
        : DEFAULT_HANDLE_OUTSET;
      return { x: handleCenter.x + outset, y: handleCenter.y };
    }
    case Position.Bottom: {
      const outset =
        handle && nodeSize?.height
          ? Math.max(0, handle.y + handle.height / 2 - nodeSize.height)
          : DEFAULT_HANDLE_OUTSET;
      return { x: handleCenter.x, y: handleCenter.y - outset };
    }
    case Position.Top: {
      const outset = handle
        ? Math.max(0, -(handle.y + handle.height / 2))
        : DEFAULT_HANDLE_OUTSET;
      return { x: handleCenter.x, y: handleCenter.y + outset };
    }
    default:
      return handleCenter;
  }
}

export function computeEdgeAnchors(params: {
  sourceX: number;
  sourceY: number;
  sourcePosition: Position;
  targetX: number;
  targetY: number;
  targetPosition: Position;
  srcHandle?: HandleBox;
  srcNodeSize?: NodeDimensions;
  tgtHandle?: HandleBox;
  tgtNodeSize?: NodeDimensions;
}): EdgeAnchorGeometry {
  const {
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    srcHandle,
    srcNodeSize,
    tgtHandle,
    tgtNodeSize,
  } = params;

  const handleSource = anchorToHandleCenter(
    sourceX,
    sourceY,
    sourcePosition,
    (srcHandle?.width ?? DEFAULT_HANDLE_SIZE) / 2,
    (srcHandle?.height ?? DEFAULT_HANDLE_SIZE) / 2,
  );
  const handleTarget = anchorToHandleCenter(
    targetX,
    targetY,
    targetPosition,
    (tgtHandle?.width ?? DEFAULT_HANDLE_SIZE) / 2,
    (tgtHandle?.height ?? DEFAULT_HANDLE_SIZE) / 2,
  );

  const cardSource = getCardBorderPoint(handleSource, sourcePosition, srcHandle, srcNodeSize);
  const cardTarget = getCardBorderPoint(handleTarget, targetPosition, tgtHandle, tgtNodeSize);

  let bezierSource = handleSource;
  let bezierTarget = handleTarget;
  if (
    sourcePosition === Position.Right &&
    targetPosition === Position.Left &&
    cardTarget.x >= cardSource.x &&
    handleSource.x > handleTarget.x
  ) {
    const midX = (cardSource.x + cardTarget.x) / 2;
    bezierSource = { x: midX, y: handleSource.y };
    bezierTarget = { x: midX, y: handleTarget.y };
  }

  return {
    cardSource,
    handleSource,
    bezierSource,
    bezierTarget,
    handleTarget,
    cardTarget,
  };
}

export function buildStemmedBezierPath(
  anchors: EdgeAnchorGeometry,
  sourcePosition: Position,
  targetPosition: Position,
): [path: string, labelX: number, labelY: number] {
  const { cardSource, bezierSource, bezierTarget, cardTarget } = anchors;
  const [bezierPath, labelX, labelY] = getBezierPath({
    sourceX: bezierSource.x,
    sourceY: bezierSource.y,
    sourcePosition,
    targetX: bezierTarget.x,
    targetY: bezierTarget.y,
    targetPosition,
  });

  const curveIdx = bezierPath.indexOf('C');
  const curveCmd = curveIdx >= 0 ? bezierPath.slice(curveIdx) : '';
  const edgePath = curveCmd
    ? `M${cardSource.x},${cardSource.y}${
        cardSource.x !== bezierSource.x || cardSource.y !== bezierSource.y
          ? ` L${bezierSource.x},${bezierSource.y}`
          : ''
      } ${curveCmd}${
        cardTarget.x !== bezierTarget.x || cardTarget.y !== bezierTarget.y
          ? ` L${cardTarget.x},${cardTarget.y}`
          : ''
      }`
    : bezierPath;

  return [edgePath, labelX, labelY];
}

export const SemanticEdge: React.FC<EdgeProps> = ({
  id,
  source,
  target,
  sourceHandleId,
  targetHandleId,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  selected,
  animated,
  label,
  data,
}) => {
  const [hovered, setHovered] = useState(false);

  const edgeData = data as SemanticEdgeData | undefined;
  const channel: PortChannel = edgeData?.channel ?? 'text';
  const isDanger = edgeData?.warningTone === 'danger';
  const showFlow = !isDanger && Boolean(edgeData?.flowing || selected || animated);
  const semanticLabel =
    edgeData?.warningLabel ??
    edgeData?.semanticLabel ??
    (typeof label === 'string' && label.trim().length > 0 ? label.trim() : undefined);

  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  const srcHandle = sourceNode?.internals.handleBounds?.source?.find((h) =>
    sourceHandleId ? h.id === sourceHandleId : true,
  );
  const tgtHandle = targetNode?.internals.handleBounds?.target?.find((h) =>
    targetHandleId ? h.id === targetHandleId : true,
  );
  const anchors = computeEdgeAnchors({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    srcHandle,
    srcNodeSize: sourceNode?.measured,
    tgtHandle,
    tgtNodeSize: targetNode?.measured,
  });

  const [edgePath, labelX, labelY] = buildStemmedBezierPath(
    anchors,
    sourcePosition,
    targetPosition,
  );

  return (
    <>
      <g
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <BaseEdge
          id={id}
          path={edgePath}
          markerEnd={markerEnd}
          style={style}
          interactionWidth={24}
          className={cn(
            'otv-semantic-edge-path',
            `otv-edge-ch-${channel}`,
            isDanger && 'otv-edge-danger',
          )}
        />
        {showFlow && (
          <path
            d={edgePath}
            fill="none"
            className={cn('otv-edge-flow-overlay', `otv-edge-ch-${channel}`)}
            aria-hidden="true"
          />
        )}
      </g>

      <EdgeLabelRenderer>
        <div
          className={cn(
            'otv-edge-label-pill nodrag nopan',
            `otv-edge-pill-ch-${channel}`,
            isDanger && 'otv-edge-pill-danger',
            selected && 'selected',
            hovered && 'hovered',
            !semanticLabel && !isDanger && 'otv-edge-pill-empty',
          )}
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
          }}
          title={edgeData?.warningTooltip}
          data-testid={isDanger ? `edge-warning-${id}` : undefined}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        >
          {semanticLabel && (
            <span className="otv-edge-label-text">
              {isDanger ? (
                <RiAlertLine size={11} aria-hidden="true" />
              ) : (
                <span className={cn('otv-port-dot', `otv-port-ch-${channel}`)} aria-hidden="true" />
              )}
              <span>{semanticLabel}</span>
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="otv-edge-delete-btn"
            aria-label={
              edgeData?.disconnectLabel ??
              (semanticLabel ? `Disconnect "${semanticLabel}"` : 'Disconnect edge')
            }
            title={
              edgeData?.disconnectLabel ??
              (semanticLabel ? `${semanticLabel} · Disconnect` : 'Disconnect edge')
            }
            icon={<RiCloseLine size={11} aria-hidden="true" />}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              edgeData?.onDelete?.(id);
            }}
          />
        </div>
      </EdgeLabelRenderer>
    </>
  );
};
