import { ConfirmDialogStyles } from '../common/ConfirmDialogStyles';
import { ModalDialog, ModalTitle } from './ModalDialog';
import { folder, getHost } from '../../host';
import { useState } from 'react';
import RiCloseLine from 'open-design-ui/icons/close-line';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { useNavigate } from 'react-router';
import { buildWorkspacePath } from '../../router/paths';
import { confirmCanvasLeave, useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';

export function LinkFolderModal() {
  const t = useI18n();
  const navigate = useNavigate();
  const locale = useAppStore((s) => s.locale);
  const linkLocalFolder = useAppStore((s) => s.linkLocalFolder);
  const closeModal = useAppStore((s) => s.closeModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const [rootDir, setRootDir] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);

  const host = getHost();

  const handleBrowse = async () => {
    const result = await host.invoke<string | null>(folder, 'selectFolder');
    if (!result.ok) {
      pushToast(t.modals.selectFolderFailed, 'error');
      return;
    }
    const picked = result.data;
    if (picked) {
      setRootDir(picked);
      if (!name) {
        const parts = picked.split(/[/\\]/).filter(Boolean);
        setName(parts[parts.length - 1] ?? '');
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rootDir.trim() || !await confirmCanvasLeave()) return;
    setLoading(true);
    try {
      const linked = await linkLocalFolder(rootDir.trim(), name.trim() || undefined);
      const cid =
        useAppStore.getState().activeCanvasId ?? linked.activeCanvasId ?? linked.canvases?.[0]?.id;
      closeModal();
      void navigate(buildWorkspacePath(linked.id, 'canvas', cid));
      pushToast(locale === 'zh-CN' ? '已关联本地文件夹' : 'Local folder linked', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to link folder', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalDialog onDismiss={closeModal} className="otv-modal otv-modal-sm otv-confirm-dialog" testId="link-folder-modal">
      <ConfirmDialogStyles />
        <div className="otv-modal-header">
            <ModalTitle className="otv-modal-title">{t.modals.linkFolderTitle}</ModalTitle>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={locale === 'zh-CN' ? '关闭' : 'Close'}
            icon={<RiCloseLine size={16} aria-hidden="true" />}
            onClick={closeModal}
          />
        </div>

        <form onSubmit={(e) => void handleSubmit(e)}>
          <div className="otv-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-14)' }}>
            <div className="otv-form-stack">
              <label htmlFor="folder-path" className="otv-muted" style={{ fontSize: 'var(--od-text-sm)' }}>
                {locale === 'zh-CN' ? '本地文件夹绝对路径' : 'Absolute Folder Path'}
              </label>
              <div style={{ display: 'flex', gap: 'var(--od-space-8)' }}>
                <Input
                  size="default"
                  className="flex-1"
                  id="folder-path"
                  value={rootDir}
                  onChange={(e) => setRootDir(e.target.value)}
                  placeholder="~/Projects/my-short-drama"
                  required
                />
                {host.available(folder) && (
                  <Button type="button" variant="secondary" size="sm" onClick={() => void handleBrowse()}>
                    {locale === 'zh-CN' ? '选择...' : 'Browse...'}
                  </Button>
                )}
              </div>
            </div>

            <div className="otv-form-stack">
              <label htmlFor="folder-name" className="otv-muted" style={{ fontSize: 'var(--od-text-sm)' }}>
                {locale === 'zh-CN' ? '项目显示名称（可选）' : 'Project Name (optional)'}
              </label>
              <Input
                size="default"
                id="folder-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={locale === 'zh-CN' ? '默认使用文件夹名称' : 'Defaults to folder name'}
              />
            </div>
          </div>

          <div className="otv-modal-footer">
            <Button type="button" variant="secondary" size="sm" onClick={closeModal}>
              {t.app.cancel}
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={loading}
              disabled={!rootDir.trim()}
            >
              {loading ? t.app.loading : t.app.confirm}
            </Button>
          </div>
        </form>
    </ModalDialog>
  );
}
