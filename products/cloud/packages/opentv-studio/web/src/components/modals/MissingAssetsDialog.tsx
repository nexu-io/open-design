import type { MissingArchiveAsset } from '@shared/types';
import { useAppStore } from '../../store/useAppStore';
import { ConfirmDialog } from '../common/ConfirmDialog';

export function MissingAssetsDialog({ items, onClose, onRetry, busy }: {
  items: MissingArchiveAsset[];
  onClose: () => void;
  onRetry?: () => void;
  busy?: boolean;
}) {
  const zh = useAppStore(s => s.locale === 'zh-CN');
  const focus = useAppStore(s => s.requestFocusNode);
  const close = zh ? '关闭' : 'Close';
  const count = new Set(items.map(item => item.relativePath)).size;
  const title = onRetry
    ? (zh ? '缺少素材，未生成项目包' : 'Missing files prevented export')
    : (zh ? '已导入项目，部分素材缺失' : 'Project imported with missing files');
  const description = onRetry
    ? (zh ? '请将原文件放回项目中的原路径，再重新打包。' : 'Restore the original files at the listed paths, then retry the export.')
    : (zh ? '请在对应节点恢复原文件，或将文件放回项目中的原路径，再重新加载。' : 'Restore the originals on the affected nodes or put them at the listed paths and reload.');
  return (
    <ConfirmDialog
      open
      testId="archive-missing-assets"
      title={title}
      details={
        <div style={{ overflowWrap: 'anywhere' }}>
          <strong>{zh ? `缺少 ${count} 个文件` : `${count} missing ${count === 1 ? 'file' : 'files'}`}</strong>
          {items.map(item => (
            <div key={JSON.stringify([item.canvasId, item.nodeId, item.relativePath])} className="otv-card otv-card-pad" style={{ marginTop: 'var(--od-space-8)' }}>
              <div>{item.canvasName || item.canvasId} · {item.nodeLabel || item.nodeId}</div>
              <div className="otv-muted" dir="auto">{item.relativePath}</div>
            </div>
          ))}
        </div>
      }
      description={description}
      confirmLabel={onRetry
        ? (zh ? '重新打包' : 'Retry export')
        : (zh ? '定位第一个节点' : 'Find first node')}
      loading={busy}
      loadingLabel={zh ? '正在打包…' : 'Exporting…'}
      confirmVariant="primary"
      cancelLabel={close}
      closeLabel={close}
      onCancel={onClose}
      onConfirm={onRetry ?? (() => {
        onClose();
        focus(items[0].nodeId);
      })}
    />
  );
}
