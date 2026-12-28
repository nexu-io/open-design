import React from 'react';
import RiCarouselView from 'open-design-ui/icons/carousel-view';
import RiAlignItemLeftLine from 'open-design-ui/icons/align-item-left-line';
import RiAlignItemTopLine from 'open-design-ui/icons/align-item-top-line';
import RiAlignItemVerticalCenterLine from 'open-design-ui/icons/align-item-vertical-center-line';
import RiBookmarkLine from 'open-design-ui/icons/bookmark-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiScissorsCutLine from 'open-design-ui/icons/scissors-cut-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import { DuplicateIcon } from '@/components/common/ToolIcons';
import { Button } from 'open-design-ui/button';
import { Divider } from 'open-design-ui/divider';
import type { AlignMode } from '@shared/canvas-graph';

export interface MultiSelectBarProps {
  selectedCount: number;
  isZh: boolean;
  runDisabledReason?: string;
  canSendToEditor?: boolean;
  onAlign: (mode: AlignMode) => void;
  onRunSelected: () => void;
  onAddToChat?: () => void;
  onSendToEditor?: () => void;
  onSaveSubgraph?: () => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onClearSelection: () => void;
}

export const MultiSelectBar: React.FC<MultiSelectBarProps> = ({
  selectedCount,
  isZh,
  runDisabledReason,
  canSendToEditor = false,
  onAlign,
  onRunSelected,
  onAddToChat,
  onSendToEditor,
  onSaveSubgraph,
  onDuplicateSelected,
  onDeleteSelected,
  onClearSelection,
}) => {
  if (selectedCount <= 1) return null;

  return (
    <div
      className="otv-multiselect-bar nowheel"
      role="toolbar"
      aria-label={isZh ? '多选节点操作栏' : 'Multi-select node actions'}
    >
      <span className="otv-multiselect-badge">
        {isZh ? `已选 ${selectedCount} 个节点` : `${selectedCount} selected`}
      </span>

      <Divider
        orientation="vertical"
        hairline="subtle"
        className="h-4"
        style={{ margin: '0 var(--od-space-2)' }}
      />

      <Button
        type="button"
        variant="ghost"
        size="xs"
        title={isZh ? '左对齐' : 'Align Left'}
        aria-label={isZh ? '左对齐' : 'Align Left'}
        icon={<RiAlignItemLeftLine size={14} aria-hidden="true" />}
        onClick={() => onAlign('left')}
      />
      <Button
        type="button"
        variant="ghost"
        size="xs"
        title={isZh ? '顶对齐' : 'Align Top'}
        aria-label={isZh ? '顶对齐' : 'Align Top'}
        icon={<RiAlignItemTopLine size={14} aria-hidden="true" />}
        onClick={() => onAlign('top')}
      />
      <Button
        type="button"
        variant="ghost"
        size="xs"
        title={isZh ? '垂直居中对齐' : 'Center Vertically'}
        aria-label={isZh ? '垂直居中对齐' : 'Center Vertically'}
        icon={<RiAlignItemVerticalCenterLine size={14} aria-hidden="true" />}
        onClick={() => onAlign('center-y')}
      />
      <Button
        type="button"
        variant="ghost"
        size="xs"
        title={isZh ? '水平等距分布' : 'Distribute Horizontally'}
        aria-label={isZh ? '水平等距分布' : 'Distribute Horizontally'}
        icon={<RiCarouselView size={14} aria-hidden="true" />}
        onClick={() => onAlign('distribute-x')}
      />

      <Divider
        orientation="vertical"
        hairline="subtle"
        className="h-4"
        style={{ margin: '0 var(--od-space-2)' }}
      />

      <Button
        type="button"
        variant="primary"
        size="sm"
        icon={<RiPlayLine size={12} aria-hidden="true" />}
        disabled={Boolean(runDisabledReason)}
        onClick={onRunSelected}
        title={runDisabledReason ?? (isZh ? '按顺序批量运行所选节点' : 'Run selected nodes in order')}
      >
        <span>{isZh ? '批量运行' : 'Run Selected'}</span>
      </Button>

      {onAddToChat && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="multiselect-add-to-chat"
          icon={<RiSparkling2Line size={13} aria-hidden="true" />}
          onClick={onAddToChat}
          title={isZh ? '将所选节点上下文带入 AI 对话' : 'Attach selected nodes to AI Chat'}
        >
          <span>{isZh ? '添加到对话' : 'Add to Chat'}</span>
        </Button>
      )}

      {onSendToEditor && canSendToEditor && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="multiselect-send-to-editor"
          icon={<RiScissorsCutLine size={13} aria-hidden="true" />}
          onClick={onSendToEditor}
          title={isZh ? '将所选媒体节点导入多轨剪辑工作台' : 'Send selected media clips to Video Editor'}
        >
          <span>{isZh ? '去剪辑' : 'Edit'}</span>
        </Button>
      )}

      {onSaveSubgraph && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          data-testid="multiselect-save-snippet"
          icon={<RiBookmarkLine size={12} aria-hidden="true" />}
          onClick={onSaveSubgraph}
          title={isZh ? '将所选节点与内部连线沉淀为可复用工作流片段' : 'Save selected nodes & edges as a reusable workflow snippet'}
        >
          <span>{isZh ? '存为片段' : 'Save Snippet'}</span>
        </Button>
      )}

      <Button
        type="button"
        variant="ghost"
        size="xs"
        title={isZh ? '复制所选节点 (⌘D)' : 'Duplicate Selected (⌘D)'}
        aria-label={isZh ? '复制所选节点' : 'Duplicate Selected'}
        icon={<DuplicateIcon size={14} aria-hidden="true" />}
        onClick={onDuplicateSelected}
      />

      <Button
        type="button"
        variant="ghost"
        size="xs"
        className="otv-multiselect-danger"
        title={isZh ? '删除所选节点 (Del)' : 'Delete Selected (Del)'}
        aria-label={isZh ? '删除所选节点' : 'Delete Selected'}
        icon={<RiDeleteBinLine size={14} aria-hidden="true" />}
        onClick={onDeleteSelected}
      />

      <Divider
        orientation="vertical"
        hairline="subtle"
        className="h-4"
        style={{ margin: '0 var(--od-space-2)' }}
      />

      <Button
        type="button"
        variant="ghost"
        size="xs"
        title={isZh ? '取消多选' : 'Clear Selection'}
        aria-label={isZh ? '取消多选' : 'Clear Selection'}
        icon={<RiCloseLine size={14} aria-hidden="true" />}
        onClick={onClearSelection}
      />
    </div>
  );
};
