import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { useEffect, useMemo, useState } from 'react';
import { HTML_COMMUNITY_BRAND_NAME } from '../../../../shared/html-community';
import { MCP_STATUS_API, type McpHttpStatus } from '../../../../shared/mcp-http';
import { FileDropPhysics } from '../../components/ui/file-drop-physics';
import { Menu, MenuItem } from '../../components/ui/Menu';
import { studioApiFetch } from '../../utils/studioApiFetch';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { RiCheckLine, RiCloseLine, RiCodeSSlashLine, RiFileCopyLine, RiMoreLine, RiPlugLine, RiUpload2Line, RiUser3Line } from 'open-design-ui/icons';
import { useIntegrationInfo } from '../useIntegrationInfo';
import heroBackdropArt from './hero-backdrop.webp';
import type { HtmlMcpTabId } from './htmlCommunityMcp';
import { useHtmlMcpTabs } from './useHtmlMcpTabs';
import { extractDroppedFiles } from './htmlDropIngestion';
import { useHtmlCommunityLayout } from './htmlCommunityLayout';

const MCP_TABS: ReadonlyArray<{ id: HtmlMcpTabId; icon: string; label: string; hint: string }> = [
  {
    id: 'remote',
    icon: 'plug-line',
    label: 'Cloud Remote MCP',
    hint: 'Sign in through your cloud MCP client. Each upload uses a temporary, single-use URL.',
  },
  {
    id: 'prompt',
    icon: 'code-s-slash-line',
    label: 'Full Agent Prompt',
    hint: 'Connects your Agent to the live MCP endpoint and workflow guide',
  },
  {
    id: 'local',
    icon: 'code-s-slash-line',
    label: 'Local Stdio',
    hint: 'Add this stdio configuration to your local AI editor MCP settings to connect directly to this workspace.',
  },
  {
    id: 'cli',
    icon: 'terminal-box-line',
    label: 'CLI One-Liner',
    hint: 'Cloud Remote MCP',
  },
];

type HtmlCommunityHeroProps = {
  hasDetailOpen: boolean;
  dragging: boolean;
  mcpModalOpen: boolean;
  onDragOver: () => void;
  onDragLeave: () => void;
  onDropFiles: (dataTransfer: DataTransfer | null) => void;
  onSelectFiles: (files: File[], source?: 'drop' | 'picker') => void;
  onOpenProfile: () => void;
  onOpenUpload: () => void;
  onOpenPasteUpload?: () => void;
  onOpenMcpModal: () => void;
  onCloseMcpModal: () => void;
  onOpenMcpSettings: () => void;
};

function HeroBackdropSvg() {
  return (
    <svg className="om-html-hero-backdrop-svg" viewBox="0 0 1440 420" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <g fill="none" stroke="var(--motion-yearend-arcade-orchid-bright)" strokeOpacity="0.18" strokeWidth="1">
        <path d="M 0 356 Q 720 206 1440 356" />
        <path d="M 110 420 Q 720 248 1330 420" />
        <path d="M 280 420 Q 720 288 1160 420" />
        <line x1="720" y1="210" x2="720" y2="420" />
        <line x1="720" y1="210" x2="210" y2="420" />
        <line x1="720" y1="210" x2="1230" y2="420" />
        <line x1="720" y1="210" x2="450" y2="420" />
        <line x1="720" y1="210" x2="990" y2="420" />
      </g>
      <g fill="none" stroke="var(--motion-yearend-arcade-white)" strokeOpacity="0.12" strokeWidth="1">
        <circle cx="204" cy="128" r="78" />
        <circle cx="204" cy="128" r="136" strokeOpacity="0.07" />
        <circle cx="1236" cy="116" r="88" />
        <circle cx="1236" cy="116" r="148" strokeOpacity="0.07" />
      </g>
      <g fill="var(--motion-yearend-arcade-white)">
        <circle cx="148" cy="76" r="1.6" fillOpacity="0.7" />
        <circle cx="242" cy="144" r="1.1" fillOpacity="0.45" />
        <circle cx="336" cy="58" r="1.4" fillOpacity="0.6" />
        <circle cx="468" cy="96" r="1" fillOpacity="0.38" />
        <circle cx="972" cy="82" r="1.2" fillOpacity="0.52" />
        <circle cx="1104" cy="64" r="1.6" fillOpacity="0.7" />
        <circle cx="1218" cy="138" r="1.1" fillOpacity="0.45" />
        <circle cx="1312" cy="88" r="1.5" fillOpacity="0.65" />
      </g>
      <g fill="var(--motion-yearend-arcade-orchid-bright)">
        <circle cx="204" cy="128" r="2.4" fillOpacity="0.85" />
        <circle cx="1236" cy="116" r="2.4" fillOpacity="0.85" />
        <circle cx="394" cy="184" r="1.2" fillOpacity="0.48" />
        <circle cx="1046" cy="196" r="1.2" fillOpacity="0.48" />
      </g>
    </svg>
  );
}

export function HtmlCommunityHero({
  hasDetailOpen,
  dragging,
  mcpModalOpen,
  onDragOver,
  onDragLeave,
  onDropFiles,
  onSelectFiles,
  onOpenProfile,
  onOpenUpload,
  onOpenPasteUpload,
  onOpenMcpModal,
  onCloseMcpModal,
  onOpenMcpSettings,
}: HtmlCommunityHeroProps) {
  const layout = useHtmlCommunityLayout();
  const { t } = useI18n();
  const [mcpStatus, setMcpStatus] = useState<McpHttpStatus | null>(null);
  const { info: integrationInfo } = useIntegrationInfo();

  const dropLabels = useMemo(() => ({
    dropIdle: t('Drop .html, folder, or .zip here'),
    dropActive: t('Drop to upload'),
    chooseFilesAria: t('Choose HTML or ZIP files to upload'),
    upToFiles: (max: number) => t('Up to {max} files', { max }),
    doneProgress: (done: number, total: number) => t('{done} of {total} done', { done, total }),
    uploaded: t('Ready'),
    uploading: t('Parsing'),
    failed: t('Could not read this file. Click to retry.'),
    skipped: (count: number, maxMb: number) => t('{count} files skipped (unsupported type or over {maxMb} MB)', { count, maxMb }),
    maxFilesReached: (max: number) => t('Only {max} files at a time', { max }),
    retryAria: (name: string) => t('Retry {name}', { name }),
    removeAria: (name: string) => t('Remove {name}', { name }),
  }), [t]);

  // Only the local server has a status endpoint. Cloud integration info already carries the MCP URL.
  const hasMcpStatus = integrationInfo !== null && integrationInfo.deployment?.type !== 'cloud';
  useEffect(() => {
    if (!mcpModalOpen || !hasMcpStatus) return;
    let cancelled = false;
    void studioApiFetch(MCP_STATUS_API)
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!cancelled && data && typeof data.publicEndpoint === 'string') {
          setMcpStatus(data as McpHttpStatus);
        }
      })
      .catch(() => {
        // fail-open: MCP status endpoint is optional; fall back to default endpoint config
        return null;
      });
    return () => { cancelled = true; };
  }, [mcpModalOpen, hasMcpStatus]);

  const { snippets: mcpSnippets, active: mcpTab, select: setMcpTab, copiedTarget, copyValue } =
    useHtmlMcpTabs(integrationInfo, mcpStatus, mcpModalOpen);
  const copiedMcp = copiedTarget === 'snippet';
  const copiedEndpoint = copiedTarget === 'endpoint';
  const activeMcpSnippet = mcpSnippets[mcpTab];
  const activeTabMeta = MCP_TABS.find(tab => tab.id === mcpTab) ?? MCP_TABS[0]!;

  return (
    <>
      <section
        className="om-html-hero"
        aria-label={HTML_COMMUNITY_BRAND_NAME}
        data-dragging={dragging || undefined}
        onDragOver={e => { e.preventDefault(); onDragOver(); }}
        onDragLeave={onDragLeave}
        onDrop={e => {
          e.preventDefault();
          e.stopPropagation();
          onDropFiles(e.dataTransfer);
        }}
      >
        {layout === 'workspace' ? (
          <>
            <img src={heroBackdropArt} alt="" aria-hidden="true" className="om-html-hero-backdrop-img" />
            <div className="om-html-hero-inner">
              <div className="om-html-hero-copy">
                {hasDetailOpen
                  ? <div className="om-html-hero-title">{t('Free HTML Hosting & Interactive Creation Community')}</div>
                  : <h1 className="om-html-hero-title">{t('Free HTML Hosting & Interactive Creation Community')}</h1>}
                <p className="om-html-hero-sub">
                  {t('Explore open-source HTML works, games, prototypes, slide decks, and dashboards')}
                </p>
              </div>

              <div className="om-html-hero-drop-wrap">
                <FileDropPhysics
                  title={t('Upload & Publish HTML')}
                  badge={t('FREE')}
                  hint={t('Supports a single .html file, a folder, or a .zip bundle')}
                  accept=".html,.htm,.zip,text/html,application/zip"
                  maxFiles={6}
                  maxSizeMb={25}
                  labels={dropLabels}
                  extractDroppedFiles={extractDroppedFiles}
                  onDragStateChange={isOver => {
                    if (isOver) onDragOver();
                    else onDragLeave();
                  }}
                  immediateHandoff
                  onBatchComplete={onSelectFiles}
                  footer={(
                    <div className="om-html-hero-strip">
                      <Button type="button" variant="plain" className="om-html-hero-strip-btn" onClick={onOpenPasteUpload ?? onOpenUpload}>
                        <RiCodeSSlashLine size={14} />
                        <span>{t('Paste HTML')}</span>
                      </Button>
                      <span className="om-html-hero-strip-sep" aria-hidden="true" />
                      <Button type="button" variant="plain" className="om-html-hero-strip-btn" onClick={onOpenMcpModal}>
                        <RiPlugLine size={14} />
                        <span>{t('Agent MCP & CLI')}</span>
                      </Button>
                    </div>
                  )}
                />
              </div>
            </div>
          </>
        ) : (
          <>
            <HeroBackdropSvg />
            <div className="om-html-hero-inner">
              <div className="om-html-hero-eyebrow-row">
                <div className="om-html-hero-eyebrow">
                  <span className="om-html-hero-dot" aria-hidden="true" />
                  <span>{t('Vibe Creation')}</span>
                </div>
              </div>

              {hasDetailOpen
                ? <div className="om-html-hero-title">{t('Free HTML Hosting & Interactive Creation Community')}</div>
                : <h1 className="om-html-hero-title">{t('Free HTML Hosting & Interactive Creation Community')}</h1>}
              <p className="om-html-hero-sub">
                {t('Explore open-source HTML works, games, prototypes, slide decks, and dashboards. Upload any HTML, folder, or ZIP for free cloud hosting, live preview, review comments, and one-click remix.')}
              </p>

              <div className="om-html-hero-actions">
                <Button type="button" variant="plain" className="om-html-hero-cta" onClick={onOpenUpload}>
                  <RiUpload2Line size={16} />
                  <span>{t('Upload & Publish HTML')}</span>
                  <span className="om-html-free-badge">{t('FREE')}</span>
                </Button>
                <Button type="button" variant="plain" className="om-html-hero-secondary-cta" onClick={onOpenProfile}>
                  <RiUser3Line size={15} />
                  <span>{t('My Profile & Links')}</span>
                </Button>
                <div className="om-html-hero-more-wrap">
                  <Menu
                    align="end"
                    aria-label={t('More actions')}
                    trigger={
                      <Button
                        type="button"
                        size="lg"
                        variant="plain"
                        className="om-html-hero-more-btn"
                        aria-label={t('More actions')}
                        icon={<RiMoreLine size={18} />}
                      />
                    }
                  >
                    <MenuItem icon={<RiUser3Line size={14} />} onClick={onOpenProfile}>
                      {t('My Profile & Links')}
                    </MenuItem>
                    <MenuItem icon={<RiPlugLine size={14} />} onClick={onOpenMcpModal}>
                      {t('Agent MCP & CLI')}
                    </MenuItem>
                  </Menu>
                </div>
              </div>

              <div className="om-html-hero-strip">
                <Button type="button" variant="plain" className="om-html-hero-strip-btn" onClick={onOpenUpload}>
                  <RiUpload2Line size={13} />
                  <span>{t('Drop .html, folder, or .zip here')}</span>
                </Button>
                <span className="om-html-hero-strip-sep" aria-hidden="true" />
                <Button type="button" variant="plain" className="om-html-hero-strip-btn" onClick={onOpenMcpModal}>
                  <RiPlugLine size={13} />
                  <span>{t('Agent MCP & CLI')}</span>
                </Button>
              </div>
            </div>
          </>
        )}
      </section>

      {mcpModalOpen && (
        <Modal
          open
          title={t('Agent MCP & CLI')}
          labels={{ close: t('Dismiss') }}
          footer={null}
          className="om-od-modal-shell"
          onOpenChange={next => { if (!next) onCloseMcpModal(); }}
        >
          <div className="contents" data-html-layout={layout}>
            <div className="om-html-mcp-dialog relative! top-auto! left-auto! transform-none! translate-none!" aria-label={t('Agent MCP & CLI')}>
              <div className="flex shrink-0 items-center justify-between gap-2">
                <div className="grid gap-0.5">
                  <h2 className="m-0 text-sm font-bold text-text-0">{t('Agent MCP & CLI')}</h2>
                  <p className="m-0 text-xs text-text-muted">
                    {t('Cloud Remote MCP')}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={t('Close')}
                  onClick={onCloseMcpModal}
                  icon={<RiCloseLine size={16} />}
                />
              </div>
              <div className="om-html-mcp-body">
                <div className="om-html-mcp-endpoint">
                  <div className="min-w-0 flex-1 grid gap-0.5">
                    <span className="text-xs font-semibold text-text-0">{t('Remote MCP (Streamable HTTP)')}</span>
                    <span className="truncate text-xs text-text-muted" title={mcpSnippets.endpoint}>
                      <code>{mcpSnippets.endpoint}</code> · {t(mcpSnippets.authRequired ? 'MCP sign-in required' : 'MCP sign-in optional')}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="plain"
                    className="om-html-card-primary-btn shrink-0"
                    onClick={() => void copyValue('endpoint')}
                  >
                    {copiedEndpoint ? <RiCheckLine size={13} /> : <RiFileCopyLine size={13} />}
                    <span>{t(copiedEndpoint ? 'Copied' : 'Copy endpoint URL')}</span>
                  </Button>
                </div>
                <Tabs
                  variant="text"
                  size="sm"
                  value={mcpTab}
                  onValueChange={value => setMcpTab(value as HtmlMcpTabId)}
                  className="gap-0"
                >
                  <TabsList className="om-html-mcp-tabs" aria-label={t('Agent integration mode')}>
                    {MCP_TABS.filter(tab => mcpSnippets[tab.id]).map(tab => (
                      <TabsTrigger
                        key={tab.id}
                        value={tab.id}
                        className="om-html-mcp-tab"
                        data-active={mcpTab === tab.id ? 'true' : undefined}
                      >
                        <RemixIcon name={tab.icon} size={13} />
                        <span>{t(tab.label)}</span>
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>
                <span className="text-xs text-text-muted">{t(activeTabMeta.hint)}</span>
                <pre className="om-html-mcp-code">{activeMcpSnippet}</pre>
              </div>
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                <Button
                  type="button"
                  size="md"
                  variant="plain"
                  className="om-html-card-primary-btn"
                  onClick={() => void copyValue('snippet')}
                >
                  {copiedMcp ? <RiCheckLine size={13} /> : <RiFileCopyLine size={13} />}
                  <span>{t(copiedMcp ? 'Copied' : 'Copy')}</span>
                </Button>
                <Button
                  type="button"
                  size="md"
                  variant="plain"
                  className="om-html-card-primary-btn"
                  onClick={() => {
                    onCloseMcpModal();
                    onOpenMcpSettings();
                  }}
                >
                  <RiPlugLine size={13} />
                  <span>{t('Open MCP Settings')}</span>
                </Button>
                <Button type="button" size="md" variant="primary" onClick={onCloseMcpModal}>
                  {t('Done')}
                </Button>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
