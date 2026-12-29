import { useLayoutEffect, useRef, type MutableRefObject, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import type { ChannelPlatform, ChannelSummary } from '../../../shared/channels';
import { RemixIcon } from '../icons/RemixIcons';
import { Tooltip } from '../components/ui/Tooltip';
import { ChannelsHubIcon } from './ChannelPlatformIcon';
import { PersonalAgentPanel } from './PersonalAgentPanel';
import type { Translate } from '../i18n/I18n';

type Props = {
  t: Translate;
  view: 'channels' | 'personal-agent';
  channels: ChannelSummary[];
  selectedPlatform: ChannelPlatform;
  selectedPlatformChannels: ChannelSummary[];
  channelsModalOpen: boolean;
  channelsModalRef: MutableRefObject<HTMLDivElement | null>;
  loading: boolean;
  authRequired: boolean;
  loadError: string | null;
  formOpen: boolean;
  activeWorkspaceName?: string | null;
  pairingHandoffBanner?: ReactNode;
  toastViewport: ReactNode;
  renderPlatformTiles: (mode: 'modal' | 'page') => ReactNode;
  renderSavedCard: (channel: ChannelSummary) => ReactNode;
  editorElement: ReactNode;
  openChannelsModal: (platform?: ChannelPlatform) => void;
  closeChannelsModal: () => void;
  loadChannels: () => void;
  handleSignIn: () => void;
  openCreateForm: (platform: ChannelPlatform) => boolean;
};

function ChannelPlatformPanel({ platform, children }: { platform: ChannelPlatform; children: ReactNode }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const content = contentRef.current;
    if (!panel || !content || typeof ResizeObserver === 'undefined') return;
    // Measure the natural content independently of the transitioning panel.
    const resize = () => { panel.style.height = `${content.offsetHeight}px`; };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(content);
    return () => observer.disconnect();
  }, [platform]);

  return (
    <div className="om-channel-platform-panel" ref={panelRef}>
      <div className="om-channel-platform-content" key={platform} ref={contentRef}>{children}</div>
    </div>
  );
}

export function ChannelSettingsLayout({
  t, view, channels, selectedPlatform, selectedPlatformChannels, channelsModalOpen, channelsModalRef,
  loading, authRequired, loadError, formOpen, activeWorkspaceName, pairingHandoffBanner, toastViewport, renderPlatformTiles, renderSavedCard, editorElement,
  openChannelsModal, closeChannelsModal, loadChannels, handleSignIn, openCreateForm,
}: Props) {
  if (view === 'personal-agent') {
    return (
      <div className="om-channels-page" data-view="personal-agent">
        <PersonalAgentPanel channels={channels} channelsReady={!authRequired} onOpenChannels={() => openChannelsModal()} onConnectPlatform={(platform) => openChannelsModal(platform)} />
        {channelsModalOpen && (
          <div className="om-channels-modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget) closeChannelsModal(); }}>
            <div ref={channelsModalRef} role="dialog" aria-modal="true" aria-label={t('Channels')} tabIndex={-1} className="om-channels-modal">
              <header className="om-channels-modal-header">
                <div className="om-channels-modal-title"><ChannelsHubIcon size={18} /><h2 className="om-subtitle">{t('Channels')}</h2></div>
                <div className="om-channels-header-actions">
                  <Tooltip label={t('Refresh')} side="bottom"><IconButton type="button" size="sm" disabled={loading} aria-label={t('Refresh')} icon={<RemixIcon name="refresh-line" size={15} className={loading ? 'om-channel-spin' : undefined} />} onClick={loadChannels} /></Tooltip>
                  <IconButton type="button" size="sm" aria-label={t('Close')} icon={<RemixIcon name="close-line" size={16} />} onClick={closeChannelsModal} />
                </div>
              </header>
              <div className="om-channels-modal-body">
                {authRequired && <div className="om-card om-settings-row om-channel-auth-card" role="status" data-auth-required="true"><div className="om-channel-feedback-lead"><RemixIcon name="login-box-line" size={16} /><p className="om-muted">{t('Sign in to OpenDesign to view and manage connected channels.')}</p></div><Button variant="ghost" type="button" className="om-button" data-primary onClick={handleSignIn}><span>{t('Sign in with OpenDesign')}</span></Button></div>}
                {!authRequired && loadError && <div className="om-channel-feedback om-channel-feedback-inline" role="alert" data-tone="error"><div className="om-channel-feedback-lead"><RemixIcon name="error-warning-line" size={15} /><p>{loadError}</p></div><Button variant="ghost" type="button" className="om-button" onClick={loadChannels}>{t('Retry')}</Button></div>}
                <section className="om-settings-section" aria-label={t('Add channel')}>{renderPlatformTiles('modal')}</section>
                <ChannelPlatformPanel platform={selectedPlatform}>
                  {editorElement}
                  {!formOpen && selectedPlatformChannels.length > 0 && <div className="om-channel-saved-list">{selectedPlatformChannels.map(renderSavedCard)}<div className="om-channel-add-another-row"><Button variant="ghost" type="button" className="om-button" onClick={() => openCreateForm(selectedPlatform)}><RemixIcon name="add-line" size={14} /><span>{t('Add another')}</span></Button></div></div>}
                </ChannelPlatformPanel>
              </div>
            </div>
          </div>
        )}
        {toastViewport}
      </div>
    );
  }
  return (
    <div className="om-settings-page om-channels-page" data-view="channels">
      <header className="om-settings-row om-channels-header"><div className="om-channels-header-lead"><span className="om-channels-hub-badge" aria-hidden="true"><ChannelsHubIcon size={20} /></span><div className="om-channels-header-copy"><div className="om-channels-header-title-row"><h1 className="om-title">{t('Channels')}</h1>{!authRequired && activeWorkspaceName && <span className="om-channels-workspace-pill" data-active-workspace-pill="true"><RemixIcon name="stack-line" size={12} /><span>{t('Workspace: {name}', { name: activeWorkspaceName })}</span></span>}</div><p className="om-muted">{t('Chat with Odi directly in your messaging apps.')}</p></div></div><div className="om-channels-header-actions"><Tooltip label={t('Refresh')} side="bottom"><IconButton type="button" size="sm" disabled={loading} aria-label={t('Refresh')} icon={<RemixIcon name="refresh-line" size={15} className={loading ? 'om-channel-spin' : undefined} />} onClick={loadChannels} /></Tooltip></div></header>
      {pairingHandoffBanner}
      <section className="om-settings-section" aria-label={t('Add channel')}><div className="om-channels-section-head"><h2 className="om-subtitle">{t('Add channel')}</h2></div>{renderPlatformTiles('page')}</section>
      {editorElement}
      <section className="om-settings-section" aria-label={t('Connected')}><div className="om-channels-section-head"><h2 className="om-subtitle">{t('Connected')}</h2>{channels.length > 0 && <span className="om-channels-section-count">{channels.length}</span>}</div>{loading && channels.length === 0 ? <div className="om-card om-channels-empty" role="status"><p className="om-muted">{t('Loading channels…')}</p></div> : authRequired ? <div className="om-card om-settings-row om-channel-auth-card" role="status" data-auth-required="true"><div className="om-channel-feedback-lead"><RemixIcon name="login-box-line" size={16} /><p className="om-muted">{t('Sign in to OpenDesign to view and manage connected channels.')}</p></div><Button variant="ghost" type="button" className="om-button" data-primary onClick={handleSignIn}><span>{t('Sign in with OpenDesign')}</span></Button></div> : loadError ? <div className="om-channel-feedback om-channel-feedback-inline" role="alert" data-tone="error"><div className="om-channel-feedback-lead"><RemixIcon name="error-warning-line" size={15} /><p>{loadError}</p></div><Button variant="ghost" type="button" className="om-button" onClick={loadChannels}>{t('Retry')}</Button></div> : channels.length === 0 ? <div className="om-card om-channels-empty"><p className="om-muted">{t('No channels connected yet')}</p></div> : <div className="om-channel-saved-list">{channels.map(renderSavedCard)}</div>}</section>
      {toastViewport}
    </div>
  );
}
