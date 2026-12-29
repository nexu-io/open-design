import { NodeToolbar, useStore } from '@xyflow/react';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiGitBranchLine from 'open-design-ui/icons/git-branch-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiZoomInLine from 'open-design-ui/icons/zoom-in-line';
import { DuplicateIcon } from '@/components/common/ToolIcons';
import { Button } from 'open-design-ui/button';
import { getQueueCopy } from '@/i18n/video-orders';
import { useAppStore } from '@/store/useAppStore';

interface NodeActionsProps {
  id: string;
  busy: boolean;
  queued?: boolean;
  hovered: boolean;
  runDisabledReason?: string;
  onPreview?: () => void;
}

export function NodeActions({ id, busy, queued = false, hovered, runDisabledReason, onPreview }: NodeActionsProps) {
  const zh = useAppStore(s => s.locale === 'zh-CN');
  const qCopy = getQueueCopy(zh);
  const run = useAppStore(s => s.runNode);
  const branch = useAppStore(s => s.branchNode);
  const duplicate = useAppStore(s => s.duplicateNode);
  const remove = useAppStore(s => s.deleteNode);

  // The title scales with the canvas. Keep the controls at screen size above it.
  // When the node is near the top edge of the viewport so clamping pushes the toolbar
  // down into the eyebrow band, right-align it away from the left eyebrow title.
  const offset = useStore(s => {
    const [, y, zoom] = s.transform;
    const node = s.nodeLookup.get(id);
    if (!node) return null;
    const top = node.internals.positionAbsolute.y * zoom + y;
    if (top + (node.measured.height ?? 0) * zoom < 0 || top > s.height) return null;
    return Math.min(28 * zoom + 8, top - 44);
  });

  const shift = useStore(s => {
    const node = s.nodeLookup.get(id);
    if (!node) return null;
    const [x, y, zoom] = s.transform;
    const left = node.internals.positionAbsolute.x * zoom + x;
    const width = (node.measured.width ?? 0) * zoom;
    if (left + width < 0 || left > s.width) return null;
    const top = node.internals.positionAbsolute.y * zoom + y;
    const idealOffset = 28 * zoom + 8;
    const clampedOffset = Math.min(idealOffset, top - 44);
    const overlapsEyebrow = clampedOffset < idealOffset - 2;
    const center = left + width / 2;
    // Keep the full five-button bar reachable at the viewport edges.
    const inset = 86;
    const desiredX = overlapsEyebrow ? left + width - inset : center;
    return Math.max(inset, Math.min(s.width - inset, desiredX)) - center;
  });
  if (offset === null || shift === null) return null;

  const actions = [
    ...(onPreview ? [{ label: zh ? '放大预览' : 'Expand preview', icon: RiZoomInLine, click: onPreview }] : []),
    {
      label: zh ? '运行此节点' : 'Run node',
      title: queued
        ? qCopy.queuedWaiting
        : (runDisabledReason || (zh ? '运行此节点' : 'Run node')),
      icon: RiPlayLine,
      click: () => run(id),
      disabled: busy || queued || Boolean(runDisabledReason),
    },
    { label: zh ? 'A/B 分支对比' : 'Branch A/B Compare', icon: RiGitBranchLine, click: () => branch(id) },
    { label: zh ? '复制节点' : 'Duplicate', icon: DuplicateIcon, click: () => duplicate(id) },
    { label: zh ? '删除节点' : 'Delete', icon: RiDeleteBinLine, click: () => remove(id) },
  ];

  return (
    <NodeToolbar
      isVisible
      offset={offset}
      style={{ translate: `${shift}px 0` }}
      data-hovered={hovered}
      className="otv-node-actions nodrag nopan"
      role="group"
      aria-label={zh ? '节点操作' : 'Node actions'}
      onClick={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
    >
      {actions.map(({ label, title, icon: Icon, click, disabled }) => (
        <Button key={label} type="button" size="xs" variant="ghost"
          title={title ?? label} aria-label={label} icon={<Icon size={15} aria-hidden="true" />}
          disabled={disabled} onClick={() => void click()} />
      ))}
    </NodeToolbar>
  );
}
