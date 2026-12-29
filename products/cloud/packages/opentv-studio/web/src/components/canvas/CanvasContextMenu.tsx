import React, { useEffect, useRef } from 'react';
import RiClipboardLine from 'open-design-ui/icons/clipboard-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiExpandDiagonalLine from 'open-design-ui/icons/expand-diagonal-line';
import RiFileCopyLine from 'open-design-ui/icons/file-copy-line';
import RiGitBranchLine from 'open-design-ui/icons/git-branch-line';
import RiLayoutGridLine from 'open-design-ui/icons/layout-grid-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiSpeedLine from 'open-design-ui/icons/speed-line';
import { DuplicateIcon } from '@/components/common/ToolIcons';
import { Button } from 'open-design-ui/button';
import { Divider } from 'open-design-ui/divider';
import type { NodeType } from '@shared/types';
import { getTranslations } from '@/i18n';
import { cloudEnabled } from '@/api/cloud';
import { getNodeTypeIcon } from '../drawers/NodeListDrawer';

export type CanvasContextMenuTarget =
  | {
      kind: 'pane';
      screenX: number;
      screenY: number;
      flowX: number;
      flowY: number;
      runStaleDisabledReason?: string;
    }
  | {
      kind: 'node';
      screenX: number;
      screenY: number;
      nodeId: string;
      nodeLabel: string;
      isStale?: boolean;
      runDisabledReason?: string;
      runFromNodeDisabledReason?: string;
    }
  | { kind: 'edge'; screenX: number; screenY: number; edgeId: string };

export interface CanvasContextMenuProps {
  target: CanvasContextMenuTarget;
  stageWidth: number;
  stageHeight: number;
  isZh: boolean;
  hasClipboard: boolean;
  staleCount: number;
  onAddNode: (type: NodeType, flowX: number, flowY: number) => void;
  onPaste: (flowX: number, flowY: number) => void;
  onAutoLayout: () => void;
  onFitView: () => void;
  onRunStale: () => void;
  onRunNode: (nodeId: string) => void;
  onRunFromNode: (nodeId: string) => void;
  onBranchNode: (nodeId: string) => void;
  onDuplicateNode: (nodeId: string) => void;
  onCopyNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
  onClose: () => void;
}

const PANE_CREATE_NODES: Array<{ type: NodeType; labelZh: string; labelEn: string }> = [
  { type: 'image', labelZh: '图片节点', labelEn: 'Image' },
  { type: 'video', labelZh: '视频节点', labelEn: 'Video' },
  { type: 'audio', labelZh: '音频节点', labelEn: 'Audio' },
  { type: 'text', labelZh: '文本节点', labelEn: 'Text' },
  { type: 'script', labelZh: '分镜脚本', labelEn: 'Script' },
  { type: 'director', labelZh: 'AI 导演台', labelEn: 'AI Director' },
  { type: 'editor', labelZh: '剪辑器', labelEn: 'Editor' },
];

export const CanvasContextMenu: React.FC<CanvasContextMenuProps> = ({
  target,
  stageWidth,
  stageHeight,
  isZh,
  hasClipboard,
  staleCount,
  onAddNode,
  onPaste,
  onAutoLayout,
  onFitView,
  onRunStale,
  onRunNode,
  onRunFromNode,
  onBranchNode,
  onDuplicateNode,
  onCopyNode,
  onDeleteNode,
  onDeleteEdge,
  onClose,
}) => {
  const { workspace } = getTranslations(isZh ? 'zh-CN' : 'en-US');
  const showBatchRegenerate = staleCount > 1;
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleMouseDown = (ev: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(ev.target as Node)) {
        onClose();
      }
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }
    };

    window.addEventListener('mousedown', handleMouseDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', handleMouseDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose]);

  const estimatedHeight =
    target.kind === 'pane'
      ? 340 + (hasClipboard ? 32 : 0) + (showBatchRegenerate ? 32 : 0)
      : target.kind === 'node'
        ? 250
        : 84;

  const left = Math.min(Math.max(12, target.screenX), Math.max(12, stageWidth - 240));
  const top = Math.min(Math.max(12, target.screenY), Math.max(12, stageHeight - estimatedHeight));

  const runAndClose = (fn: () => void) => {
    fn();
    onClose();
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={isZh ? '画布上下文菜单' : 'Canvas context menu'}
      className="otv-ctx-menu nowheel"
      style={{ left, top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {target.kind === 'pane' && (
        <>
          <div className="otv-ctx-header">
            <span>{isZh ? '在此位置创建节点' : 'Add Node Here'}</span>
          </div>

          {PANE_CREATE_NODES.filter((item) => item.type !== 'director' || cloudEnabled('CanvasDirector')).map((item) => (
            <Button
              key={item.type}
              type="button"
              role="menuitem"
              variant="plain"
              className="otv-ctx-item"
              onClick={() => runAndClose(() => onAddNode(item.type, target.flowX, target.flowY))}
            >
              <span className="otv-ctx-item-main">
                <span className="otv-ctx-item-icon" aria-hidden="true">
                  {getNodeTypeIcon(item.type)}
                </span>
                <span>{isZh ? item.labelZh : item.labelEn}</span>
              </span>
            </Button>
          ))}

          <Divider hairline="subtle" className="otv-ctx-divider" />

          {hasClipboard && (
            <Button
              type="button"
              role="menuitem"
              variant="plain"
              className="otv-ctx-item"
              onClick={() => runAndClose(() => onPaste(target.flowX, target.flowY))}
            >
              <span className="otv-ctx-item-main">
                <RiClipboardLine size={13} className="otv-ctx-item-icon" aria-hidden="true" />
                <span>{isZh ? '粘贴节点' : 'Paste'}</span>
              </span>
              <span className="otv-ctx-shortcut">⌘V</span>
            </Button>
          )}

          <Button
            type="button"
            role="menuitem"
            variant="plain"
            className="otv-ctx-item"
            onClick={() => runAndClose(onAutoLayout)}
          >
            <span className="otv-ctx-item-main">
              <RiLayoutGridLine size={13} className="otv-ctx-item-icon" aria-hidden="true" />
              <span>{isZh ? '自动整理布局' : 'Auto-Layout'}</span>
            </span>
            <span className="otv-ctx-shortcut">⇧L</span>
          </Button>

          <Button
            type="button"
            role="menuitem"
            variant="plain"
            className="otv-ctx-item"
            onClick={() => runAndClose(onFitView)}
          >
            <span className="otv-ctx-item-main">
              <RiExpandDiagonalLine size={13} className="otv-ctx-item-icon" aria-hidden="true" />
              <span>{isZh ? '适应画布视图' : 'Fit View'}</span>
            </span>
            <span className="otv-ctx-shortcut">⌘0</span>
          </Button>

          {showBatchRegenerate && (
            <>
              <Divider hairline="subtle" className="otv-ctx-divider" />
              <Button
                type="button"
                role="menuitem"
                variant="plain"
                className="otv-ctx-item warning"
                disabled={Boolean(target.runStaleDisabledReason)}
                title={target.runStaleDisabledReason}
                onClick={() => runAndClose(onRunStale)}
              >
                <span className="otv-ctx-item-main">
                  <span>{workspace.regenerateNodes(staleCount)}</span>
                </span>
              </Button>
            </>
          )}
        </>
      )}

      {target.kind === 'node' && (
        <>
          <div className="otv-ctx-header">
            <span className="otv-ctx-header-title" title={target.nodeLabel}>
              {target.nodeLabel}
            </span>
          </div>

          <Button
            type="button"
            role="menuitem"
            variant="plain"
            className="otv-ctx-item"
            disabled={Boolean(target.runDisabledReason)}
            title={target.runDisabledReason}
            onClick={() => runAndClose(() => onRunNode(target.nodeId))}
          >
            <span className="otv-ctx-item-main">
              {!target.isStale && <RiPlayLine size={13} className="otv-ctx-item-icon" aria-hidden="true" />}
              <span>{target.isStale ? workspace.regenerate : isZh ? '运行此节点' : 'Run This Node'}</span>
            </span>
          </Button>

          <Button
            type="button"
            role="menuitem"
            variant="plain"
            className="otv-ctx-item"
            disabled={Boolean(target.runFromNodeDisabledReason)}
            title={target.runFromNodeDisabledReason}
            onClick={() => runAndClose(() => onRunFromNode(target.nodeId))}
          >
            <span className="otv-ctx-item-main">
              <RiSpeedLine size={13} className="otv-ctx-item-icon" aria-hidden="true" />
              <span>{isZh ? '运行此节点及下游' : 'Run Node & Downstream'}</span>
            </span>
          </Button>

          <Button
            type="button"
            role="menuitem"
            variant="plain"
            className="otv-ctx-item"
            onClick={() => runAndClose(() => onBranchNode(target.nodeId))}
          >
            <span className="otv-ctx-item-main">
              <RiGitBranchLine size={13} className="otv-ctx-item-icon" aria-hidden="true" />
              <span>{isZh ? 'A/B 分支对比' : 'Branch A/B Compare'}</span>
            </span>
          </Button>

          <Divider hairline="subtle" className="otv-ctx-divider" />

          <Button
            type="button"
            role="menuitem"
            variant="plain"
            className="otv-ctx-item"
            onClick={() => runAndClose(() => onCopyNode(target.nodeId))}
          >
            <span className="otv-ctx-item-main">
              <RiFileCopyLine size={13} className="otv-ctx-item-icon" aria-hidden="true" />
              <span>{isZh ? '复制' : 'Copy'}</span>
            </span>
            <span className="otv-ctx-shortcut">⌘C</span>
          </Button>

          <Button
            type="button"
            role="menuitem"
            variant="plain"
            className="otv-ctx-item"
            onClick={() => runAndClose(() => onDuplicateNode(target.nodeId))}
          >
            <span className="otv-ctx-item-main">
              <DuplicateIcon size={13} className="otv-ctx-item-icon" aria-hidden="true" />
              <span>{isZh ? '创建副本' : 'Duplicate'}</span>
            </span>
            <span className="otv-ctx-shortcut">⌘D</span>
          </Button>

          <Divider hairline="subtle" className="otv-ctx-divider" />

          <Button
            type="button"
            role="menuitem"
            variant="plain"
            className="otv-ctx-item danger"
            onClick={() => runAndClose(() => onDeleteNode(target.nodeId))}
          >
            <span className="otv-ctx-item-main">
              <RiDeleteBinLine size={13} className="otv-ctx-item-icon" aria-hidden="true" />
              <span>{isZh ? '删除节点' : 'Delete'}</span>
            </span>
            <span className="otv-ctx-shortcut">Del</span>
          </Button>
        </>
      )}

      {target.kind === 'edge' && (
        <>
          <div className="otv-ctx-header">
            <span>{isZh ? '连线操作' : 'Connection'}</span>
          </div>

          <Button
            type="button"
            role="menuitem"
            variant="plain"
            className="otv-ctx-item danger"
            onClick={() => runAndClose(() => onDeleteEdge(target.edgeId))}
          >
            <span className="otv-ctx-item-main">
              <RiDeleteBinLine size={13} className="otv-ctx-item-icon" aria-hidden="true" />
              <span>{isZh ? '删除连线' : 'Delete Connection'}</span>
            </span>
            <span className="otv-ctx-shortcut">Del</span>
          </Button>
        </>
      )}
    </div>
  );
};
