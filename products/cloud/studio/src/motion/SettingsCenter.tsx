import { BrandLogo } from '../../../packages/design-system/react/BrandLogo';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { readTrackingRuntimeConfigFromDocument } from '../../../shared/tracking-runtime-config';
import '../../../packages/design-system/studio/mcp.css';
import '../../../packages/design-system/studio/discovery.css';
import { Button } from 'open-design-ui/button';
import { Divider } from 'open-design-ui/divider';
import { Input } from 'open-design-ui/input';
import * as tracking from './pageTracking';
import type { McpEntry } from './pageTracking';
import { trackV2ElementClicked } from './trackingV2';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import { useEffect, useState, type ReactNode } from 'react';
import { modelKinds } from '../../../shared/provider-directory';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import { RemixIcon } from '../icons/RemixIcons';
import { languages, useI18n, type Locale } from '../i18n/I18n';
import { Select } from '../components/ui/Select';
import { AppearanceSettings } from './AppearanceSettings';
import { ModelSettings, modelKindLabel } from './ModelSettings';
import { ModelSettingsSignInGuide, useModelSettingsSignedOut } from './CloudModelSettings';
import { AccountSettings } from './AccountSettingsPanel';
import { PrivacySettings } from './PrivacySettings';
import { clickMethod, clickOption, trackStudioClick } from './editorTracking';
import { ModelSwitcher } from './ModelSwitcher';
import { useProviderDirectory } from './useProviderDirectory';
import { gatewayRequest } from './gatewayClient';
import { SettingsError, SettingsLoading, Toggle } from './settingsPrimitives';
import { AgentSettings, DefaultAgentCard } from './AgentSettings';
import { DesktopLocalAgentSettings } from '../local-agent/DesktopLocalAgentSettings';
import { trackLocalAgentSettingsNavClick } from '../local-agent/localAgentTracking';
import { useDesktopLocalAgent } from '../local-agent/desktopLocalAgentClient';
import { DiagnosticExport } from './DiagnosticExport';
import { discord, feishu } from './CommunityLink';
import { GITHUB_REPOSITORY, repositorySupportLinks } from './githubRepository';
import { openDesignLocalizedUrl } from './navigationUrls';
import { SettingsSurfaceBoundary } from './SettingsSurfaceBoundary';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { getDesktopBridge, getDesktopHostBridge, isDesktopApp, loadHostRuntimeInfo, useDesktopUpdateState } from '../utils/platformHost';
import { useAutoMultimodalGeneration, useFollowUpBehavior } from '../utils/superAgentPreferences';
import type { SuperAgentFollowUpMode } from '../../../shared/super-agent';

import type { SettingsSection } from './workspacePageRouting';
export type { SettingsSection } from './workspacePageRouting';
import { visibleSettingsCenterSections, settingsSectionLabel } from './settingsMeta';
import { ChannelSettings } from './ChannelSettings';
import { RiArrowLeftLine, RiArrowRightLine, RiDownload2Line, RiExternalLinkLine, RiFolderOpenLine, RiPlugLine, RiRefreshLine, RiSearchLine } from 'open-design-ui/icons';

const cloudModelKinds = ['image', 'video', 'audio'] as const;

export function SettingsCenter({ openFreeImages, section: requestedSection, onSection: onSectionRaw, onBack, onHome, openConnections, providerId, onProviderChange, mcp, hasProject = false }: { openFreeImages?: (modelId: string) => void; hasProject?: boolean; section: SettingsSection; onSection: (section: SettingsSection) => void; onBack?: () => void; onHome?: () => void; openConnections: (entry: McpEntry) => void; providerId?: string | null; onProviderChange?: (id: string | null) => void; mcp?: ReactNode }) {
  const localAgentsEnabled = useCloudFeatureEnabled('localAgents');
  const desktopLocalAgent = useDesktopLocalAgent();
  const desktopLocalActive = desktopLocalAgent.available || desktopLocalAgent.connecting;
  const showLocalAgents = localAgentsEnabled || desktopLocalActive;
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const cloudDiskless = useCloudDisklessMode();
  const openDesignBrand = cloudDiskless || isDesktopApp() || desktopLocalActive;
  const section = cloudDiskless && requestedSection === 'privacy' ? 'general' : requestedSection;
  const sections = visibleSettingsCenterSections(showLocalAgents, modelProvidersEnabled, cloudDiskless, openDesignBrand);
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const filtered = rankSearchResults(sections, search, item => ({
    id: item.id,
    title: t(item.label),
    subtitle: t(item.group),
    aliases: [item.label, item.group],
  })).map(r => r.item);
  // One view per section shown; the section is remounted for each route.
  useEffect(() => { tracking.reportSettingsPageView(section === 'channels' ? 'general' : section, hasProject); }, [section]);
  const onSection = (next: SettingsSection) => {
    if (next !== section) {
      if (next === 'channels') {
        trackV2ElementClicked(
          {
            page: 'settings',
            area: 'sidebar',
            element: 'nav_channels',
            nav_target: 'settings',
            option_value: 'channels',
          },
          { studio: 'none', workType: 'none' },
        );
      } else if (next === 'local') {
        trackLocalAgentSettingsNavClick();
      } else {
        tracking.reportSettingsClick('settings_nav', 'section_select', { settings_section: next });
      }
    }
    onSectionRaw(next);
  };
  return <div className="om-settings-center" onKeyDown={event => event.stopPropagation()}>
    <div className="om-settings-navigation-slot"><div className="om-settings-navigation-clip"><aside className="om-settings-navigation">
      <div className="om-settings-heading">
        {onBack
          ? <Button variant="plain" type="button" className="om-nav-item" onClick={onBack}><RiArrowLeftLine size={16} />{t('Go back')}</Button>
          : <h1 className="om-navigation-title">{t('Settings')}</h1>}
        <div className="om-settings-mobile-navigation"><Select label={t('Settings')} value={section} onCommit={value => onSection(value as SettingsSection)} options={sections.map(item => ({ value: item.id, label: t(item.label), icon: <RemixIcon name={item.icon} size={16} /> }))} /></div>
      </div>
      <Input
        size="default"
        type="search"
        prefix={<RiSearchLine size={15} className="text-text-muted" />}
        value={search}
        onValueChange={setSearch}
        placeholder={t('Search settings…')}
        aria-label={t('Search settings')}
      />
      <nav aria-label={t('Settings')} className="om-settings-sections">{filtered.map((item, index) => <div key={item.id}>{index > 0 && filtered[index - 1]?.group !== item.group && <Divider hairline="faint" className="my-1" />}{filtered[index - 1]?.group !== item.group && <p className="om-eyebrow">{t(item.group)}</p>}<Button variant="plain" className="om-nav-item" aria-current={section === item.id ? 'page' : undefined} onClick={event => { if (item.id === 'privacy' && section !== 'privacy') trackStudioClick('settings', 'privacy_settings', undefined, clickMethod(event)); onSection(item.id); }}><RemixIcon name={item.icon} size={16} /><span>{t(item.label)}</span></Button></div>)}{!filtered.length && <p className="om-muted">{t('No matching settings')}</p>}</nav>
    </aside></div></div>
    <main key={section} className="om-settings-main" aria-label={t(settingsSectionLabel(section, showLocalAgents, modelProvidersEnabled, cloudDiskless, openDesignBrand))}>
      <SettingsSurfaceBoundary surface={`settings:${section}`}>
      {section === 'channels' ? <ChannelSettings /> : section === 'mcp' ? mcp : section === 'local' ? (desktopLocalAgent.available || desktopLocalAgent.connecting ? <DesktopLocalAgentSettings /> : <AgentSettings />) : section === 'providers' ? <ModelSettings key={section} openAccount={() => onSection('account')} providerId={providerId} onProviderChange={onProviderChange} />
        : section === 'account' || section === 'subscription' ? <AccountSettings openFreeImages={openFreeImages} key={section} subscription={section === 'subscription'} openProviders={() => onSection('providers')} onHome={onHome} />
        : section === 'models' && !localAgentsEnabled ? <CloudDefaultModels openProviders={modelProvidersEnabled ? () => onSection('providers') : undefined} openAccount={() => onSection('subscription')} openSignIn={() => onSection('account')} />
        : section === 'models' ? <DefaultModels openProviders={modelProvidersEnabled ? () => onSection('providers') : undefined} />
        : section === 'appearance' ? <AppearanceSettings />
        : section === 'privacy' ? <div className="om-settings-page"><h1 className="om-title">{t('Privacy & data')}</h1><PrivacySettings embedded onClose={() => {}} /></div>
        : section === 'general' ? <GeneralSettings openConnections={() => openConnections('settings_general')} />
        : <ResourceSettings about={section === 'about'} openConnections={() => openConnections('settings_resources')} openDesignBrand={openDesignBrand} />}
      </SettingsSurfaceBoundary>
    </main>
  </div>;
}
function CloudDefaultModels({ openProviders, openAccount, openSignIn }: { openProviders?: () => void; openAccount: () => void; openSignIn: () => void }) {
  const { t, locale } = useI18n();
  const directory = useProviderDirectory();
  const signedOut = useModelSettingsSignedOut(directory.authRequired);
  const hasModels = (directory.data?.models.length ?? 0) > 0;
  return (
    <div className="om-settings-page">
      <h1 className="om-title">{t('Default models')}</h1>
      <p className="om-muted">{t('Choose the workspace default model for each media capability.')}</p>
      {signedOut ? <ModelSettingsSignInGuide openAccount={openSignIn} /> : directory.error ? <SettingsError retry={directory.refresh} /> : !directory.data ? <SettingsLoading /> : (
        <>
          {!hasModels && (
            <section className="om-card om-plan-guide" data-empty-models="true">
              <div className="om-plan-guide-head">
                <h2 className="om-subtitle">{t('No media models available yet')}</h2>
                <span className="om-badge" data-active="true">{t('Plus and above')}</span>
              </div>
              <p className="om-muted">
                {t('Your OpenDesign workspace currently has no available image, video or audio models. Upgrade to Plus to unlock multimodal generation, then sync models.')}
              </p>
              <div className="om-settings-actions">
                <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={() => {
                  trackV2ElementClicked(
                    {
                      page: 'settings',
                      area: 'settings_nav',
                      element: 'connect_provider',
                      option_value: 'check_plan',
                      nav_target: 'account',
                    },
                    { studio: 'none', workType: 'none' },
                  );
                  openAccount();
                }}>
                  {t('Check account & plan')}
                </Button>
                {openProviders && (
                  <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => {
                    trackV2ElementClicked(
                      {
                        page: 'settings',
                        area: 'settings_nav',
                        element: 'connect_provider',
                        option_value: 'model_gateway',
                        nav_target: 'settings',
                      },
                      { studio: 'none', workType: 'none' },
                    );
                    openProviders();
                  }}>
                    {t('Model settings')}
                  </Button>
                )}
              </div>
            </section>
          )}
          <div className="om-card">
            {cloudModelKinds.map(kind => {
              const model = directory.data?.models.find(item => item.id === directory.data?.defaults[kind]);
              const provider = directory.data?.providers.find(item => item.id === model?.provider);
              return (
                <div className="om-preference-row" key={kind}>
                  <div>
                    <h2 className="om-subtitle">{modelKindLabel(kind, t, locale)}</h2>
                    <p className="om-muted">
                      {model
                        ? `${provider?.label ?? 'OpenDesign'} · ${model.label}${!provider?.available || !model.enabled ? ' · ' + t('Unavailable') : ''}`
                        : t(directory.data?.defaults[kind] ? 'Unavailable model' : hasModels ? 'No default selected' : 'No models available')}
                    </p>
                  </div>
                  <ModelSwitcher capability={kind} label={t('Choose model')} openSettings={openProviders} />
                </div>
              );
            })}
          </div>
        </>
      )}
      <p className="om-muted">{t('External MCP Agents use these workspace defaults when a generation request omits an explicit model.')}</p>
    </div>
  );
}

function DefaultModels({ openProviders }: { openProviders?: () => void }) {
  const { t, locale } = useI18n(), directory = useProviderDirectory();
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  return <div className="om-settings-page"><h1 className="om-title">{t('Default Agent & models')}</h1><p className="om-muted">{t(modelProvidersEnabled ? 'Choose a provider and model for each capability. Account models and BYOK work together.' : 'Choose the workspace default model for each media capability.')}</p><DefaultAgentCard />
    {directory.error ? <SettingsError retry={directory.refresh} /> : !directory.data ? <SettingsLoading /> : <div className="om-card">{modelKinds.map(kind => {
      const model = directory.data?.models.find(model => model.id === directory.data?.defaults[kind]);
      const provider = directory.data?.providers.find(provider => provider.id === model?.provider);
      return <div className="om-preference-row" key={kind}><div><h2 className="om-subtitle">{modelKindLabel(kind, t, locale)}</h2><p className="om-muted">{model ? `${provider?.label} · ${model.label}${!provider?.available || !model.enabled ? ' · ' + t('Unavailable') : ''}` : t(directory.data?.defaults[kind] ? 'Unavailable model' : 'No default selected')}</p></div><ModelSwitcher capability={kind} label={t('Choose model')} openSettings={openProviders} /></div>;
    })}</div>}
    <p className="om-muted">{t('Language and embedding selections are saved for Agent integrations. Editing is performed by your connected Agent.')}</p>
  </div>;
}
function GeneralSettings({ openConnections }: { openConnections?: () => void }) {
  const { t, locale, setLocale } = useI18n();
  const toast = useToast();
  const [followUpBehavior, setFollowUpBehavior] = useFollowUpBehavior();
  const autoMultimodal = useAutoMultimodalGeneration();
  const handleToggleAutoMultimodal = async (enabled: boolean) => {
    trackV2ElementClicked(
      {
        page: 'settings',
        area: 'settings_nav',
        element: 'toggle_setting',
        option_value: enabled ? 'auto_multimodal_on' : 'auto_multimodal_off',
      },
      { studio: 'none', workType: 'none' },
    );
    const ok = await autoMultimodal.setEnabled(enabled);
    if (ok) toast.showToast(t('Settings saved'), 'info');
    else toast.showToast(t('Could not save setting.'), 'error');
  };
  return <div className="om-settings-page"><h1 className="om-title">{t('General')}</h1><div className="om-card"><div className="om-preference-row"><div><h2 className="om-subtitle">{t('Language')}</h2><p className="om-muted">{t('Display language for the workspace')}</p></div><div className="om-preference-control"><Select label={t('Language')} value={locale} onCommit={value => {
    if (value !== locale) {
      trackStudioClick('settings', 'language_change', undefined, undefined, clickOption(value));
      trackV2ElementClicked(
        {
          page: 'settings',
          area: 'settings_nav',
          element: 'toggle_setting',
          option_value: sanitizeSnakeEnum(`language_${value}`),
        },
        { studio: 'none', workType: 'none' },
      );
    }
    setLocale(value as Locale);
  }} options={languages.map(item => ({ value: item.locale, label: item.label }))} /></div></div>{openConnections && <div className="om-preference-row"><div><h2 className="om-subtitle">{t('Connect Agent')}</h2><p className="om-muted">{t('Connect your preferred Agent to this workspace.')}</p></div><Button size="sm" variant="ghost" className="om-button h-auto" onClick={openConnections}>{t('Set up connection')}</Button></div>}</div><section className="om-card om-card-stack"><h2 className="om-subtitle">{t('Follow-ups')}</h2><div className="om-preference-row"><div><h3 className="om-subtitle">{t('Follow-up behavior')}</h3><p className="om-muted">{t('Queue follow-ups while the agent runs or steer the current run. Press ⌘ / Ctrl + Enter to do the opposite for one message.')}</p></div><div className="om-preference-control"><Select label={t('Follow-up behavior')} value={followUpBehavior} onCommit={value => {
    if (value !== followUpBehavior) {
      trackV2ElementClicked(
        {
          page: 'settings',
          area: 'settings_nav',
          element: 'toggle_setting',
          option_value: sanitizeSnakeEnum(`follow_up_${value}`),
        },
        { studio: 'none', workType: 'none' },
      );
    }
    setFollowUpBehavior(value as SuperAgentFollowUpMode);
  }} options={[{ value: 'steer', label: t('Steer') }, { value: 'queue', label: t('Queue') }]} /></div></div></section><section className="om-card om-card-stack"><div className="om-preference-row"><div><h2 className="om-subtitle">{t('Auto-generate multimodal assets')}</h2><p className="om-muted">{t('Automatically generate AI images, video, and audio in tasks. Turn off to confirm before each generation.')}</p></div><Toggle label={t('Auto-generate multimodal assets')} checked={autoMultimodal.enabled} disabled={autoMultimodal.saving} onChange={enabled => void handleToggleAutoMultimodal(enabled)} /></div></section><section className="om-card om-card-stack"><h2 className="om-subtitle">{t('Keyboard shortcuts')}</h2><div className="om-preference-row"><span>{t('Open settings')}</span><kbd>⌘ / Ctrl + ,</kbd></div><div className="om-preference-row"><span>{t('Toggle project list')}</span><kbd>Alt + B</kbd></div><div className="om-preference-row"><span>{t('Close menu or dialog')}</span><kbd>Esc</kbd></div></section><StudioToastViewport {...toast} /></div>;
}
function readBootstrapAppVersion(): string | undefined {
  const cfg = readTrackingRuntimeConfigFromDocument();
  const base = cfg?.appVersion?.trim();
  if (!base) return undefined;
  const commit = cfg?.appCommit?.trim();
  return commit && !/^0+$/.test(commit) ? `${base} (${commit})` : base;
}

async function readDesktopVersion() {
  const host = getDesktopHostBridge();
  const version = host && (await loadHostRuntimeInfo(host))?.shellVersion?.trim();
  return version || (await getDesktopBridge()?.getAppInfo())?.appVersion?.trim();
}

function ResourceSettings({ about, openConnections, openDesignBrand = false }: { about: boolean; openConnections?: () => void; openDesignBrand?: boolean }) {
  const { t, locale } = useI18n();
  const desktopApp = isDesktopApp();
  const cloud = useCloudDisklessMode();
  const updater = useDesktopUpdateState();
  const communityLinks = locale === 'zh-CN' ? [feishu, discord] : [discord, feishu];
  const [desktopVersion, setDesktopVersion] = useState<string>();
  const [version, setVersion] = useState<string | undefined>(() => readBootstrapAppVersion());
  const [versionLoaded, setVersionLoaded] = useState<boolean>(() => Boolean(readBootstrapAppVersion()));
  useEffect(() => {
    let active = true;
    const tasks: Promise<unknown>[] = [];
    if (desktopApp) {
      tasks.push(
        readDesktopVersion()
          .then(value => { if (active) setDesktopVersion(value); })
          .catch(() => {}),
      );
    }
    tasks.push(
      gatewayRequest<{ version?: string }>('health')
        .then(data => {
          if (active && data?.version) setVersion(current => current || data.version);
        })
        .catch(async () => {
          // `/motion-api/health` checks external readiness (DB/Redis/S3) and can return 503 transiently.
          // Fall back to the lightweight liveness probe in cloud mode before treating version as missing.
          if (!cloud || !active) return;
          try {
            const res = await fetch('/api/health/live');
            if (!res.ok) return;
            const live = (await res.json()) as { version?: string };
            if (active && typeof live?.version === 'string' && live.version.trim()) {
              setVersion(current => current || live.version!.trim());
            }
          } catch {
            // Keep bootstrap version if present; omit unavailable badge in cloud mode.
          }
        }),
    );
    void Promise.allSettled(tasks).finally(() => {
      if (active) setVersionLoaded(true);
    });
    return () => { active = false; };
  }, [desktopApp, cloud]);
  const links = [
    { label: 'Documentation', href: `${GITHUB_REPOSITORY}/tree/main/docs`, icon: 'file-text-line' },
    { label: "What's new", href: openDesignLocalizedUrl(locale, '/updates/'), icon: 'history-line' },
    ...repositorySupportLinks,
    { label: 'View source code', href: GITHUB_REPOSITORY, icon: 'code-s-slash-line' },
  ];
  const updateStatusLabel =
    updater.state?.status === 'available'
      ? t('Update available: {version}', { version: updater.state.availableVersion || '' })
      : updater.state?.status === 'downloading'
        ? t('Downloading update… {progress}%', { progress: updater.state.progress ?? 0 })
        : updater.state?.status === 'downloaded'
          ? t('Update {version} ready to install', { version: updater.state.availableVersion || '' })
          : updater.state?.status === 'up-to-date'
            ? t('You are on the latest version')
            : updater.state?.status === 'checking'
              ? t('Checking for updates…')
              : updater.state?.status === 'unsupported'
                ? t('Auto-update applies to packaged desktop releases.')
                : updater.state?.status === 'error'
                  ? updater.state.message || t('Update check failed')
                  : t('Desktop updates keep OpenDesign current.');
  const useOpenDesignBrand = cloud || desktopApp || openDesignBrand;
  return <div className="om-settings-page">
    <h1 className="om-title">{t(settingsSectionLabel(about ? 'about' : 'help', undefined, undefined, cloud, useOpenDesignBrand))}</h1>
    {about && (
      <section className="om-card om-about-identity">
        {useOpenDesignBrand ? <BrandLogo variant="editor" /> : (
          <>
            <h2 className="om-product-brand" aria-label="OpenMotion" />
            <p className="om-muted">{t('An editable workspace for AI video and motion.')}</p>
          </>
        )}
        {desktopVersion && <span className="om-badge">{t('Desktop version {version}', { version: desktopVersion })}</span>}
        {version && (cloud || !desktopVersion) && <span className="om-badge">
          {desktopApp ? t('Web Studio build {version}', { version }) : `${t('Version')} ${version}`}
        </span>}
        {!desktopVersion && !version && !cloud && versionLoaded && <span className="om-badge">{t('Version unavailable')}</span>}
      </section>
    )}
    {about && desktopApp && (
      <section className="om-card om-card-stack">
        <div className="om-runtime-card-head">
          <h2 className="om-subtitle">{t('Desktop updates')}</h2>
          <div className="om-runtime-row-actions">
            {updater.state?.status === 'available' && (
              <Button size="sm" variant="ghost" className="om-button h-auto" data-primary disabled={updater.busy} onClick={() => void updater.downloadUpdate()}>
                <RiDownload2Line size={14} />{t('Download update')}
              </Button>
            )}
            {updater.state?.status === 'downloaded' && (
              <Button size="sm" variant="ghost" className="om-button h-auto" data-primary disabled={updater.busy} onClick={() => void updater.installUpdateNow()}>
                <RiRefreshLine size={14} />{t('Restart to update')}
              </Button>
            )}
            <Button size="sm" variant="ghost" className="om-button h-auto" disabled={updater.busy} onClick={() => void updater.checkForUpdates()}>
              <RiRefreshLine size={14} />{t('Check for updates')}
            </Button>
          </div>
        </div>
        <p className="om-muted">{updateStatusLabel}</p>
      </section>
    )}
    <div className="om-card om-resource-links">{links.map((link, index) => <a className="om-nav-item om-resource-link" key={link.href} href={link.href} target="_blank" rel="noopener noreferrer" onClick={() => tracking.reportSettingsClick('help_resources', 'open_resource', { position: index + 1 })}><span className="om-menu-label"><RemixIcon name={link.icon} size={16} />{t(link.label)}</span><RiExternalLinkLine size={16} /></a>)}{openConnections && <Button variant="plain" className="om-nav-item om-resource-link" onClick={openConnections}><span className="om-menu-label"><RiPlugLine size={16} />{t('Connect Agent')}</span><RiArrowRightLine size={16} /></Button>}</div>
    {!about && <section className="om-card om-resource-links" aria-labelledby="om-community-heading">
      <h2 id="om-community-heading" className="om-subtitle">{t('Community')}</h2>
      {communityLinks.map((link, index) => <a key={link.href} className="om-nav-item om-resource-link" href={link.href} target="_blank" rel="noopener noreferrer" onClick={() => tracking.reportSettingsClick('help_resources', 'community', { position: index + 1 })}>
        <span>{link === feishu ? t('Feishu group') : link.platform}</span><RiExternalLinkLine size={16} />
      </a>)}
    </section>}
    {!about && (
      <section className="om-card om-card-stack">
        <div className="om-runtime-card-head">
          <h2 className="om-subtitle">{t('Diagnostics & logs')}</h2>
          {desktopApp && (
            <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => void getDesktopBridge()?.openLogsFolder()}>
              <RiFolderOpenLine size={15} />
              {t('Open logs folder')}
            </Button>
          )}
        </div>
        <DiagnosticExport />
      </section>
    )}
    {about && <section className="om-card om-card-stack"><h2 className="om-subtitle">{t('Acknowledgements')}</h2><p className="om-muted">{t('Built with Hyperframes and the OpenMotion design system. Provider presets include the MIT-licensed Cherry Studio registry. Account connections use OpenDesign.')}</p><a className="om-text-link" href="https://github.com/nexu-io/openmotion/blob/main/shared/provider-registry-NOTICE.md" target="_blank" rel="noreferrer">{t('Licenses & acknowledgements')}</a></section>}
  </div>;
}
