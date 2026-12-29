import React, { useEffect, useState } from 'react';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiDownload2Line from 'open-design-ui/icons/download-2-line';
import RiFileCopyLine from 'open-design-ui/icons/file-copy-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import { buildAssetUrl } from '@shared/asset-urls';
import { api } from '@/api/client';
import { FileKindIcon } from '@/components/common/ComposerAttachmentTray';
import { useAppStore } from '@/store/useAppStore';
import { getFileVisualKind } from '@/utils/composerFiles';
import { formatUserError } from '@/utils/errorDisplay';
import { Button } from 'open-design-ui/button';

function isTextPreviewable(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return (
    /\.(txt|md|markdown|csv|fountain|srt|vtt|lrc|ass|ssa|json|ya?ml|xml|toml|ts|tsx|js|jsx|mjs|cjs|py|sh|html?|css|scss|sql|svg|sculta|forma)$/i.test(
      lower,
    ) || !lower.includes('.')
  );
}

export const FilePreviewModal: React.FC<{ isZh?: boolean }> = ({ isZh = true }) => {
  const filePreview = useAppStore((s) => s.filePreview);
  const closeFilePreview = useAppStore((s) => s.closeFilePreview);

  const [loading, setLoading] = useState(false);
  const [content, setContent] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const visualKind = filePreview ? getFileVisualKind(filePreview.path) : 'file';
  const canReadText = filePreview ? isTextPreviewable(filePreview.path) : false;
  const mediaUrl = filePreview ? buildAssetUrl(filePreview.projectId, filePreview.path) : '';

  useEffect(() => {
    if (!filePreview || !canReadText) {
      setLoading(false);
      setError(null);
      setContent('');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setContent('');
    api
      .readProjectFileContent(filePreview.projectId, filePreview.path)
      .then((res) => {
        if (!cancelled) setContent(res.content);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            formatUserError(
              err instanceof Error ? err.message : isZh ? '读取文件失败' : 'Failed to load file',
              isZh ? 'zh-CN' : 'en-US',
            ),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filePreview, canReadText, isZh]);

  if (!filePreview) return null;

  const lines = content ? content.split('\n') : [];

  return (
    <div className="otv-file-modal-overlay" onClick={closeFilePreview}>
      <div className="otv-file-modal" onClick={(e) => e.stopPropagation()}>
        <div className="otv-file-modal-header">
          <div className="otv-file-modal-title otv-truncate">
            <FileKindIcon name={filePreview.path} size={14} />
            <span className="otv-truncate">{filePreview.path}</span>
            {filePreview.line ? <span className="otv-file-line-tag">L{filePreview.line}</span> : null}
          </div>
          <div className="otv-file-modal-actions">
            {canReadText && content && (
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(content);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1400);
                }}
              >
                {copied ? <RiCheckLine size={12} /> : <RiFileCopyLine size={12} />}
                <span>{copied ? (isZh ? '已复制' : 'Copied') : isZh ? '复制' : 'Copy'}</span>
              </Button>
            )}
            {mediaUrl && (
              <a
                className="otv-file-download-link"
                href={mediaUrl}
                download={filePreview.path.split('/').pop() || 'file'}
              >
                <RiDownload2Line size={12} aria-hidden="true" />
                <span>{isZh ? '下载' : 'Download'}</span>
              </a>
            )}
            <Button
              variant="plain"
              type="button"
              className="otv-icon-action"
              aria-label={isZh ? '关闭预览' : 'Close preview'}
              onClick={closeFilePreview}
            >
              <RiCloseLine size={15} />
            </Button>
          </div>
        </div>

        <div className="otv-file-modal-body">
          {visualKind === 'image' && mediaUrl ? (
            <div className="otv-file-modal-media">
              <img src={mediaUrl} alt={filePreview.path} />
            </div>
          ) : visualKind === 'video' && mediaUrl ? (
            <div className="otv-file-modal-media">
              <video controls src={mediaUrl} />
            </div>
          ) : visualKind === 'audio' && mediaUrl ? (
            <div className="otv-file-modal-media">
              <audio controls src={mediaUrl} />
            </div>
          ) : !canReadText ? (
            <div className="otv-file-modal-binary">
              <FileKindIcon name={filePreview.path} size={32} />
              <p>{filePreview.path}</p>
              <span>
                {isZh
                  ? '该文件格式暂不支持内联文本预览，可直接下载查看。'
                  : 'Inline preview is not available for this file type. Download to view.'}
              </span>
            </div>
          ) : loading ? (
            <div className="otv-file-modal-loading">
              <RiLoader4Line size={18} className="otv-spin" />
              <span>{isZh ? '加载文件内容...' : 'Loading file...'}</span>
            </div>
          ) : error ? (
            <div className="otv-file-modal-error">{error}</div>
          ) : (
            <div className="otv-file-code-lines">
              {lines.map((lineText, idx) => {
                const ln = idx + 1;
                const isTarget = filePreview.line === ln;
                return (
                  <div key={ln} className={`otv-file-code-line ${isTarget ? 'is-highlight' : ''}`}>
                    <span className="otv-file-ln">{ln}</span>
                    <span className="otv-file-text">{lineText || ' '}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
