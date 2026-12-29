import { useState } from 'react';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiFileCodeLine from 'open-design-ui/icons/file-code-line';
import RiFileLine from 'open-design-ui/icons/file-line';
import RiFileTextLine from 'open-design-ui/icons/file-text-line';
import RiFileZipLine from 'open-design-ui/icons/file-zip-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiImageLine from 'open-design-ui/icons/image-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiMusic2Line from 'open-design-ui/icons/music-2-line';
import { ModelAssetIcon } from '@/components/common/ToolIcons';
import type { AssetKind } from '@shared/types';
import { Button } from 'open-design-ui/button';
import {
  formatFileSize,
  getFileVisualKind,
  middleTruncateFilename,
} from '@/utils/composerFiles';

export interface ComposerAttachmentItem {
  id: string;
  name: string;
  kind?: AssetKind;
  mimeType?: string;
  sizeBytes?: number;
  previewUrl?: string;
  detail?: string;
}

export function FileKindIcon({
  name,
  mimeType,
  kind,
  size = 13,
}: {
  name: string;
  mimeType?: string;
  kind?: AssetKind;
  size?: number;
}) {
  const visual = getFileVisualKind(name, mimeType, kind);
  switch (visual) {
    case 'image':
      return <RiImageLine size={size} aria-hidden="true" />;
    case 'video':
      return <RiFilmLine size={size} aria-hidden="true" />;
    case 'audio':
      return <RiMusic2Line size={size} aria-hidden="true" />;
    case 'code':
      return <RiFileCodeLine size={size} aria-hidden="true" />;
    case 'document':
      return <RiFileTextLine size={size} aria-hidden="true" />;
    case 'archive':
      return <RiFileZipLine size={size} aria-hidden="true" />;
    case 'model3d':
      return <ModelAssetIcon size={size} />;
    default:
      return <RiFileLine size={size} aria-hidden="true" />;
  }
}

function AttachmentThumb({ item }: { item: ComposerAttachmentItem }) {
  const [failed, setFailed] = useState(false);
  const visual = getFileVisualKind(item.name, item.mimeType, item.kind);
  if (visual === 'video' && item.previewUrl?.startsWith('blob:') && !failed) {
    return <video className="otv-att-chip-thumb" muted playsInline preload="metadata"
      src={item.previewUrl} aria-hidden="true" onError={() => setFailed(true)} />;
  }
  if (visual === 'image' && item.previewUrl && !failed) {
    return (
      <img
        src={item.previewUrl}
        alt=""
        className="otv-att-chip-thumb"
        draggable={false}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span className="otv-att-chip-icon" aria-hidden="true">
      <FileKindIcon name={item.name} mimeType={item.mimeType} kind={item.kind} size={13} />
    </span>
  );
}

export interface ComposerAttachmentTrayProps {
  items: readonly ComposerAttachmentItem[];
  uploading?: boolean;
  readOnly?: boolean;
  isZh?: boolean;
  compact?: boolean;
  selection?: { id: string; onSelect: (id: string) => void; disabled?: boolean };
  onPreview?: (item: ComposerAttachmentItem) => void;
  onRemove?: (id: string) => void;
  onClear?: () => void;
}

export function ComposerAttachmentTray({
  items,
  uploading = false,
  readOnly = false,
  isZh = true,
  compact = false,
  selection,
  onPreview,
  onRemove,
  onClear,
}: ComposerAttachmentTrayProps) {
  if (!items.length && !uploading) return null;

  return (
    <div
      className={`otv-att-tray ${compact ? 'is-compact' : ''} ${readOnly ? 'is-readonly' : ''}`}
      role="list"
      aria-label={isZh ? '已附加文件' : 'Attached files'}
    >
      {items.map((item) => {
        const selected = selection ? selection.id === item.id : undefined;
        const sizeLabel = formatFileSize(item.sizeBytes);
        const tooltip = sizeLabel ? `${item.name} · ${sizeLabel}` : item.name;
        const label = middleTruncateFilename(item.name, compact ? 22 : 28);
        return (
          <div key={item.id} className="otv-att-chip" role="listitem" title={tooltip}>
            {selection || onPreview ? (
              <Button
                variant="plain"
                type="button"
                className="otv-att-chip-main"
                aria-pressed={selected}
                aria-label={selection ? item.name : undefined}
                disabled={selection?.disabled}
                onClick={() => selection ? selection.onSelect(item.id) : onPreview?.(item)}
              >
                <AttachmentThumb item={item} />
                <span className="otv-att-chip-name">{label}</span>
                {item.detail && <span>{item.detail}</span>}
                {selected && <RiCheckLine size={13} aria-hidden="true" />}
              </Button>
            ) : (
              <span className="otv-att-chip-main">
                <AttachmentThumb item={item} />
                <span className="otv-att-chip-name">{label}</span>
                {item.detail && <span>{item.detail}</span>}
              </span>
            )}
            {!readOnly && onRemove && (
              <Button
                variant="plain"
                type="button"
                className="otv-att-chip-remove"
                aria-label={isZh ? `移除 ${item.name}` : `Remove ${item.name}`}
                onClick={() => onRemove(item.id)}
              >
                <RiCloseLine size={11} />
              </Button>
            )}
          </div>
        );
      })}
      {uploading && (
        <div className="otv-att-chip is-uploading" role="status">
          <RiLoader4Line size={12} className="otv-spin" aria-hidden="true" />
          <span className="otv-att-chip-name">{isZh ? '正在上传…' : 'Uploading…'}</span>
        </div>
      )}
      {!readOnly && onClear && items.length > 1 && (
        <Button
          variant="plain"
          type="button"
          className="otv-att-clear-btn"
          onClick={onClear}
        >
          {isZh ? '清空' : 'Clear'}
        </Button>
      )}
    </div>
  );
}
