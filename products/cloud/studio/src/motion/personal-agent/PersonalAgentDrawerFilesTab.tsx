import { useMemo, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  SharedMenuRoot,
  SharedMenuTrigger,
  createMenuHandle,
} from '../../components/ui/Menu';
import { Tooltip } from '../../components/ui/Tooltip';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import type { DrawerFileItem } from './drawerHelpers';

export type PersonalAgentDrawerFilesTabProps = {
  filesList: DrawerFileItem[];
  onOpenFile: (file: DrawerFileItem) => void;
  onDownloadFile: (file: DrawerFileItem) => void;
  onOpenChat: (chatId: string) => void;
  onOpenInternal: (path: string) => void;
  onCopyLink: (url: string) => void;
};

export function PersonalAgentDrawerFilesTab({
  filesList,
  onOpenFile,
  onDownloadFile,
  onOpenChat,
  onOpenInternal,
  onCopyLink,
}: PersonalAgentDrawerFilesTabProps) {
  const { t } = useI18n();
  const [fileSearch, setFileSearch] = useState('');
  const fileMenuHandle = useMemo(() => createMenuHandle<DrawerFileItem>(), []);

  const filteredFiles = useMemo(() => {
    const q = fileSearch.trim().toLowerCase();
    if (!q) return filesList;
    return filesList.filter((f) =>
      f.title.toLowerCase().includes(q)
      || (f.sessionTitle?.toLowerCase().includes(q) ?? false),
    );
  }, [filesList, fileSearch]);

  return (
    <div className="om-pa-drawer-body">
      <div className="om-pa-search-wrap">
        <RemixIcon name="search-line" size={13} />
        <input
          type="text"
          data-panel-search-input
          value={fileSearch}
          placeholder={t('Search files…')}
          onChange={(e) => setFileSearch(e.target.value)}
        />
      </div>
      {filteredFiles.length === 0 ? (
        <div className="om-pa-drawer-empty">
          <p className="om-pa-muted-empty">{t('No files yet')}</p>
        </div>
      ) : (
        <div className="om-pa-outputs-list">
          {filteredFiles.map((file) => (
            <div key={file.key} className="om-pa-output-row">
              <span className="om-pa-output-icon" data-tone={file.tone} aria-hidden="true">
                <RemixIcon name={file.icon} size={14} />
              </span>
              <div className="om-pa-output-copy">
                <Button
                  variant="plain"
                  type="button"
                  className="om-pa-output-title-btn"
                  title={file.title}
                  onClick={() => onOpenFile(file)}
                >
                  <span className="om-pa-output-title">{file.title}</span>
                </Button>
                {file.sessionId && file.sessionTitle && (
                  <Tooltip label={t('Open source task')} description={file.sessionTitle} side="top">
                    <Button
                      variant="plain"
                      type="button"
                      className="om-pa-output-source"
                      onClick={() => onOpenChat(file.sessionId!)}
                    >
                      <RemixIcon name="chat-1-line" size={11} />
                      <span className="om-pa-output-source-label">{file.sessionTitle}</span>
                    </Button>
                  </Tooltip>
                )}
              </div>
              <span className="om-pa-output-actions">
                <Tooltip label={t('Open')} side="top">
                  {file.internalPath ? (
                    <IconButton
                      className="om-pa-output-btn"
                      icon={<RemixIcon name="arrow-right-up-line" size={13} />}
                      aria-label={t('Open')}
                      onClick={() => onOpenInternal(file.internalPath!)}
                    />
                  ) : (
                    <a
                      className="om-pa-output-link-btn"
                      href={file.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t('Open')}
                    >
                      <RemixIcon name="external-link-line" size={13} />
                    </a>
                  )}
                </Tooltip>
                <SharedMenuTrigger
                  handle={fileMenuHandle}
                  payload={file}
                  tooltip={t('More')}
                  trigger={
                    <IconButton
                      className="om-pa-output-btn"
                      icon={<RemixIcon name="more-line" size={14} />}
                      aria-label={t('More')}
                    />
                  }
                />
              </span>
            </div>
          ))}
        </div>
      )}
      <SharedMenuRoot
        handle={fileMenuHandle}
        side="bottom"
        align="end"
        className="max-w-(--available-width)"
        aria-label={t('More')}
      >
        {(payload) => payload ? (
          <>
            {payload.sessionId && (
              <>
                <MenuGroup>
                  <MenuGroupLabel>{t('Source task')}</MenuGroupLabel>
                  <MenuItem
                    icon={<RemixIcon name="chat-1-line" size={14} />}
                    onClick={() => onOpenChat(payload.sessionId!)}
                  >
                    {payload.sessionTitle || t('View task')}
                  </MenuItem>
                </MenuGroup>
                <MenuSeparator />
              </>
            )}
            <MenuItem
              icon={<RemixIcon name={payload.internalPath ? 'arrow-right-up-line' : 'external-link-line'} size={14} />}
              onClick={() => onOpenFile(payload)}
            >
              {t('Open')}
            </MenuItem>
            {payload.downloadUrl && (
              <MenuItem
                icon={<RemixIcon name="download-2-line" size={14} />}
                onClick={() => onDownloadFile(payload)}
              >
                {t('Download')}
              </MenuItem>
            )}
            <MenuItem
              icon={<RemixIcon name="link" size={14} />}
              onClick={() => onCopyLink(payload.url)}
            >
              {t('Copy link')}
            </MenuItem>
          </>
        ) : null}
      </SharedMenuRoot>
    </div>
  );
}
