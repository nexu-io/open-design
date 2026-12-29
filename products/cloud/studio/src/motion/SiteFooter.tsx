import { memo } from 'react';
import { Button } from 'open-design-ui/button';
import { BrandLogo } from '../../../packages/design-system/react/BrandLogo';
import type { CreativeStudio } from '../../../shared/studio-catalog';
import { openDesignModels } from '../../../shared/opendesign-models';
import { openDesignVideoModels } from '../../../shared/video-features';
import { scenarioDefinitions, type ScenarioId } from '../../../shared/scenarios';
import { languages, useI18n, type Locale } from '../i18n/I18n';
import { Select } from '../components/ui/Select';
import { discord, feishu } from './CommunityLink';
import { GITHUB_REPOSITORY } from './githubRepository';
import { clickOption, trackStudioClick } from './editorTracking';
import { creativeStudios, mediaEditorDestination, sceneDestination, studioScenes, type StudioDestination } from './creativeStudios';
import { useOptionalWorkspaceChrome, type WorkspaceChrome } from './WorkspaceChromeContext';
import { generationMenuModels, imageScene } from './imageMenuModels';
import { peekCachedGateway } from './gatewayCache';
import { useMediaCatalog } from './useMediaCatalog';
import { destinationTarget, reportCreativeClick, type CreativeTarget } from './exploreTracking';
import { HOME_COMMUNITY_PATH } from './homeRoutes';
import { workspacePageHref } from './workspacePageRouting';
import { writeWorkspaceHistory } from '../utils/workspaceHistory';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { trackV2ElementClicked } from './trackingV2';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import './siteFooter.css';
import { readPublicBase } from '../../../shared/public-base';
import { openDesignLocalizedUrl } from './navigationUrls';
import { studioPathname } from '../utils/publicBase';
import { RiGlobalLine } from 'open-design-ui/icons';

const openDesignSiteLocalePrefix: Partial<Record<Locale, string>> = {
  'zh-CN': '/zh',
  ja: '/ja',
  ko: '/ko',
  de: '/de',
  fr: '/fr',
  ru: '/ru',
  es: '/es',
  'pt-BR': '/pt-br',
  it: '/it',
  tr: '/tr',
};
export const openDesignSiteUrl = (locale: Locale, path: string) =>
  openDesignLocalizedUrl(locale, path);
const footerLegalHref = (locale: Locale, path: string) =>
  readPublicBase() ? `${openDesignSiteLocalePrefix[locale] ?? ''}${path}` : openDesignSiteUrl(locale, path);

type FooterSocialIcon = 'x' | 'discord' | 'feishu' | 'github' | 'youtube';
const footerSocialLinks: ReadonlyArray<{ id: FooterSocialIcon; label: string; href: string }> = [
  { id: 'x', label: 'X', href: 'https://x.com/OpenDesignHQ' },
  { id: 'discord', label: discord.platform, href: discord.href },
  { id: 'github', label: 'GitHub', href: GITHUB_REPOSITORY },
  { id: 'youtube', label: 'YouTube', href: 'https://www.youtube.com/@Open-Design-ai' },
];
const footerWorkspaceExternalLinks = [
  { label: 'Documentation', href: `${GITHUB_REPOSITORY}/tree/main/docs` },
] as const;
const footerCompanyLinks: ReadonlyArray<{ label: string; path?: string; href?: string }> = [
  { label: 'About', path: '/about/' },
  { label: 'Careers', path: '/careers/' },
  { label: 'Become a Partner', path: '/affiliates/' },
  { label: 'FAQ', path: '/faq/' },
  { label: 'Report an issue', href: `${GITHUB_REPOSITORY}/issues/new/choose` },
];
const footerBarLegalLinks = [
  { label: 'Privacy Policy', path: '/privacy/' },
  { label: 'Terms of Service', path: '/terms/' },
  { label: 'Refund Policy', path: '/refund-policy/' },
] as const;
const footerStudioOrder: ReadonlyArray<{ id: CreativeStudio['id']; label: string }> = [
  { id: 'game', label: 'Game Studio' },
  { id: 'motion', label: 'Motion Studio' },
  { id: 'design', label: 'Design Studio' },
  { id: 'ads', label: 'Marketing Studio' },
];
const footerVideoScene = studioScenes.find(scene => scene.id === 'text-to-video')!;
const NANO_BANANA_3_MODEL = { key: 'image:nano-banana-3', label: 'Nano Banana 3', modelId: 'opendesign:nano-banana-3-lite' } as const;
const fallbackFooterImageModels = [
  ...openDesignModels
    .filter(model => model.modality === 'image')
    .map(model => ({ key: `image:${model.modelId}`, label: model.label, modelId: `opendesign:${model.modelId}` })),
  NANO_BANANA_3_MODEL,
];
const fallbackFooterVideoModels = openDesignVideoModels
  .map(model => ({ key: `video:${model.modelId}`, label: model.label, modelId: `opendesign:${model.modelId}` }));
type FooterModelItem =
  | { key: string; kind: 'agent'; id: string; label: string; hubId?: string }
  | { key: string; kind: 'image' | 'video'; label: string; modelId: string };

const footerAgentModels: readonly FooterModelItem[] = [
  { key: 'agent:claude-fable-5-2', kind: 'agent', id: 'claude-fable-5-2', label: 'Claude Fable 5.2', hubId: 'fable-5-2' },
  { key: 'agent:claude-opus-5-5', kind: 'agent', id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
];

const FOOTER_MODEL_PRIORITY: readonly RegExp[] = [
  /^nano banana 3$/i,
  /^claude fable 5\.2$/i,
  /^claude opus 5\.5$/i,
  /^seedance 2\.5$/i,
  /^gpt image 2\.6 flare$/i,
  /^gpt image 2\.6 sunburst$/i,
  /^gpt image 2\.6/i,
  /^seedream 5\.5$/i,
  /^seedream 5\.0 flash$/i,
  /^magi-2$/i,
  /^seedance 2\.5 flash$/i,
  /^wan 2\.7$/i,
];

function footerModelPriorityRank(label: string): number {
  const index = FOOTER_MODEL_PRIORITY.findIndex(pattern => pattern.test(label.trim()));
  return index === -1 ? FOOTER_MODEL_PRIORITY.length : index;
}

function openCommunityPage() {
  const explore = new URL(workspacePageHref(window.location.href, { explore: true, community: null, medium: null }), window.location.origin);
  explore.pathname = HOME_COMMUNITY_PATH;
  const target = explore.pathname + explore.search + explore.hash;
  if (studioPathname().replace(/\/$/, '') === HOME_COMMUNITY_PATH) {
    document.querySelector('main.om-explore')?.scrollTo({ top: 0, behavior: 'smooth' });
    document.querySelectorAll<HTMLElement>(
      'main.om-explore[data-home-community] .om-game-community-main, main.om-explore[data-home-community] .om-game-community-rail',
    ).forEach(pane => pane.scrollTo({ top: 0, behavior: 'smooth' }));
    return;
  }
  writeWorkspaceHistory(target);
}

const defaultTrackFooterClick = (
  element: Parameters<typeof reportCreativeClick>[2],
  target: CreativeTarget = {},
) => reportCreativeClick('explore', 'capability_index', element, target);

function FooterSocialGlyph({ id }: { id: FooterSocialIcon }) {
  switch (id) {
    case 'x':
      return <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.65l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25h6.815l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77z" /></svg>;
    case 'discord':
      return <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M20.317 4.369a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.6 12.6 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.74 19.74 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.009c.12.099.246.198.373.292a.077.077 0 0 1-.006.127c-.598.349-1.22.645-1.873.891a.076.076 0 0 0-.04.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.056c.5-5.177-.838-9.674-3.549-13.66a.06.06 0 0 0-.031-.028zM8.02 15.331c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" /></svg>;
    case 'feishu':
      return <img src={feishu.icon} width="18" height="18" alt="" aria-hidden="true" />;
    case 'github':
      return <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23A11.5 11.5 0 0 1 12 5.803c1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222 0 1.606-.014 2.898-.014 3.293 0 .322.216.694.825.576C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" /></svg>;
    case 'youtube':
      return <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" /></svg>;
  }
}

export type SiteFooterNavigation = {
  onNavigate?: (destination: StudioDestination) => void;
  onChooseStudio?: (studio: CreativeStudio) => void;
  onModelHub?: (id: string) => void;
  onOpenAgent?: () => void;
  onBrandKit?: () => void;
  onMcp?: () => void;
  onStartScenario?: (id: ScenarioId) => void;
  onOpenScenarioHub?: () => void;
};

export type SiteFooterProps = SiteFooterNavigation & {
  /** Enable live gateway model polling (e.g. on Explore). When false, reads cached models without triggering fetches. */
  active?: boolean;
  onOpenLibrary?: WorkspaceChrome['openLibrary'];
  onOpenAssets?: () => void;
  onOpenProviders?: () => void;
  onOpenSkills?: WorkspaceChrome['openSkills'];
  /** Optional click tracker override so non-Explore host pages (e.g. MCP) attribute footer clicks to their own funnel. */
  onTrack?: (element: Parameters<typeof reportCreativeClick>[2], target?: CreativeTarget) => void;
};

export const SiteFooter = memo(function SiteFooter({
  active = false,
  onNavigate,
  onChooseStudio,
  onModelHub,
  onOpenAgent,
  onBrandKit,
  onMcp,
  onStartScenario,
  onOpenScenarioHub,
  onOpenLibrary,
  onOpenAssets,
  onOpenProviders,
  onOpenSkills,
  onTrack,
}: SiteFooterProps) {
  const track = onTrack ?? defaultTrackFooterClick;
  const { t, locale, setLocale } = useI18n();
  const chrome = useOptionalWorkspaceChrome();
  const gamesEnabled = useCloudFeatureEnabled('gameStudio');
  const designEnabled = useCloudFeatureEnabled('designStudio');
  const openAdsEnabled = useCloudFeatureEnabled('openAds');
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const cloudDiskless = useCloudDisklessMode();
  const openLibrary = onOpenLibrary ?? chrome?.openLibrary;
  const openAssets = onOpenAssets ?? chrome?.openAssets;
  const openModelSettings = onOpenProviders ?? chrome?.openModelSettings;
  const openSkills = onOpenSkills ?? chrome?.openSkills;

  const gateway = useMediaCatalog(active);
  const resolvedCatalog = gateway.catalog ?? peekCachedGateway();
  const catalogModels = resolvedCatalog?.models ?? [];
  const catalogProviders = resolvedCatalog?.status.providers ?? [];
  const liveImageModels = generationMenuModels(catalogModels, catalogProviders, imageScene).slice(0, 6);
  const liveVideoModels = generationMenuModels(catalogModels, catalogProviders, footerVideoScene).slice(0, 6);
  const mappedLiveImageModels = liveImageModels
    .map(family => {
      const isNanoBanana3 = /nano[\s._/-]*banana[\s._/-]*3/i.test(family.representative.modelId)
        || /nano[\s._/-]*banana[\s._/-]*3/i.test(family.label);
      return {
        key: isNanoBanana3 ? NANO_BANANA_3_MODEL.key : family.key,
        label: isNanoBanana3 ? NANO_BANANA_3_MODEL.label : family.label,
        modelId: family.representative.id,
      };
    })
    .filter((model, index, list) => list.findIndex(item => item.key === model.key) === index);
  const imageModels = mappedLiveImageModels.length > 0
    ? (mappedLiveImageModels.some(model => model.key === NANO_BANANA_3_MODEL.key)
        ? mappedLiveImageModels
        : [...mappedLiveImageModels.slice(0, 5), NANO_BANANA_3_MODEL])
    : fallbackFooterImageModels;
  const videoModels = liveVideoModels.length > 0
    ? liveVideoModels.map(family => ({ key: family.key, label: family.label, modelId: family.representative.id }))
    : fallbackFooterVideoModels;
  const unifiedModels: FooterModelItem[] = [
    ...footerAgentModels,
    ...imageModels.map(model => ({ key: model.key, kind: 'image' as const, label: model.label, modelId: model.modelId })),
    ...videoModels.map(model => ({ key: model.key, kind: 'video' as const, label: model.label, modelId: model.modelId })),
  ].sort((a, b) => footerModelPriorityRank(a.label) - footerModelPriorityRank(b.label));
  const featuredStudios = footerStudioOrder
    .filter(entry => (gamesEnabled || entry.id !== 'game') && (designEnabled || entry.id !== 'design') && (openAdsEnabled || entry.id !== 'ads'))
    .map(entry => ({ ...entry, studio: creativeStudios.find(studio => studio.id === entry.id) }))
    .filter((entry): entry is { id: CreativeStudio['id']; label: string; studio: CreativeStudio } => Boolean(entry.studio));

  return <footer className="om-capability-index" aria-label={t('Capability index')}><div className="om-capability-inner">
    <div className="om-capability-main">
      <div className="om-capability-brand">
        <h2 className="om-capability-sr-heading" lang="en">Open Design</h2>
        <a className="om-capability-brand-link" href={openDesignSiteUrl(locale, '/')} target="_blank" rel="noopener noreferrer" aria-label="OpenDesign">
          <BrandLogo variant="editor" />
        </a>
        <nav className="om-capability-social" aria-label={t('Social channels')}>
          {footerSocialLinks.map(link => (
            <a key={link.id} href={link.href} target="_blank" rel="noopener noreferrer" aria-label={link.label} title={link.label}>
              <FooterSocialGlyph id={link.id} />
            </a>
          ))}
          {locale === 'zh-CN' && (
            <a href={feishu.href} target="_blank" rel="noopener noreferrer" aria-label={t('Feishu group')} title={t('Feishu group')}>
              <FooterSocialGlyph id="feishu" />
            </a>
          )}
        </nav>
        <div className="om-capability-locale">
          <Select
            label={t('Language')}
            value={locale}
            className="om-capability-locale-trigger"
            onCommit={value => {
              if (value !== locale) {
                trackV2ElementClicked({
                  page: 'explore',
                  area: 'capability_index',
                  element: 'toggle_setting',
                  option_value: sanitizeSnakeEnum(value),
                });
                trackStudioClick('settings', 'language_change', undefined, undefined, clickOption(value));
              }
              setLocale(value as Locale);
            }}
            options={languages.map(item => ({
              value: item.locale,
              label: item.label,
              icon: <RiGlobalLine size={16} />,
            }))}
          />
        </div>
      </div>
      <div className="om-capability-columns">
        {/* Column 1: Studios + Workflows */}
        <div className="om-capability-column-stack">
          <div className="om-capability-section">
            <h3>{t('Studios')}</h3>
            <div className="om-capability-list">
              {featuredStudios.map(({ id, label, studio }) => (
                <Button variant="plain" className="om-nav-item" key={id} onClick={() => {
                  track('open_studio', { studio: studio.id });
                  onChooseStudio?.(studio);
                }}>{t(label)}</Button>
              ))}
            </div>
          </div>
          {onStartScenario && <div className="om-capability-section">
            <h3>{t('Workflows')}</h3>
            <div className="om-capability-list">
              {scenarioDefinitions.map(scenario => <Button variant="plain" className="om-nav-item" key={scenario.id} onClick={() => {
                track('select_scene', { navTarget: 'workflows', studio: scenario.id });
                onStartScenario(scenario.id);
              }}>{t(scenario.title)}</Button>)}
              {onOpenScenarioHub && <Button variant="plain" className="om-nav-item om-capability-all-link" onClick={() => {
                track('open_studio', { navTarget: 'workflows' });
                onOpenScenarioHub();
              }}>{t('All workflows')}<span aria-hidden="true"> →</span></Button>}
            </div>
          </div>}
        </div>

        {/* Column 2: Models (unified list) */}
        <div className="om-capability-column-stack">
          <div className="om-capability-section">
            <h3>{t('Models')}</h3>
            <div className="om-capability-list">
              {unifiedModels.map(model => (
                <Button variant="plain" className="om-nav-item" key={model.key} onClick={() => {
                  if (model.kind === 'agent') {
                    track('select_model', { model: model.id });
                    if (model.hubId && onModelHub) onModelHub(model.hubId);
                    else onOpenAgent?.();
                    return;
                  }
                  const target = sceneDestination(model.kind === 'image' ? imageScene : footerVideoScene, null, model.modelId);
                  track('select_model', { medium: model.kind, model: model.modelId, ...destinationTarget(target) });
                  onNavigate?.(target);
                }}>{model.label}</Button>
              ))}
            </div>
          </div>
        </div>

        {/* Column 3: Generation (full column) */}
        <div className="om-capability-column-stack">
          <div className="om-capability-section">
            <h3>{t('Generation')}</h3>
            <div className="om-capability-list">
              {studioScenes.map(scene => (
                <Button variant="plain" className="om-nav-item" key={scene.id} onClick={() => {
                  const target = mediaEditorDestination(scene);
                  track('select_scene', destinationTarget(target));
                  onNavigate?.(target);
                }}>{t(scene.label)}</Button>
              ))}
            </div>
          </div>
        </div>

        {/* Column 4: Workspace + Company */}
        <div className="om-capability-column-stack">
          <div className="om-capability-section">
            <h3>{t('Workspace')}</h3>
            <div className="om-capability-list">
              {gamesEnabled && <Button variant="plain" className="om-nav-item" onClick={() => { track('open_studio', { navTarget: 'community' }); openCommunityPage(); }}>{t('Community', undefined, 'home nav')}</Button>}
              <Button variant="plain" className="om-nav-item" onClick={event => { track('template_library'); openLibrary?.(event.currentTarget); }}>{t('Template library')}</Button>
              {onBrandKit && <Button variant="plain" className="om-nav-item" onClick={() => { track('open_brand_kit'); onBrandKit(); }}>{t('Brand Kit')}</Button>}
              <Button variant="plain" className="om-nav-item" onClick={() => { track('open_assets'); openAssets?.(); }}>{t('Workspace assets')}</Button>
              {modelProvidersEnabled && openModelSettings && <Button variant="plain" className="om-nav-item" onClick={() => { track('open_providers'); openModelSettings(); }}>{t('Model providers')}</Button>}
              {onMcp && <Button variant="plain" className="om-nav-item" onClick={() => { track('open_mcp'); onMcp(); }}>{t('MCP · Connect Agent')}</Button>}
              <div className="om-index-skills">
                <div className="om-subtitle">
                  <Button variant="plain" className="om-nav-item" onClick={event => {
                    track('open_skills');
                    openSkills?.(null, event.currentTarget);
                  }}>{t('Skills')}<span aria-hidden="true"> →</span></Button>
                </div>
              </div>
              {footerWorkspaceExternalLinks.map(link => (
                <a key={link.label} className="om-capability-ext-link" href={link.href} target="_blank" rel="noopener noreferrer">{t(link.label)}</a>
              ))}
            </div>
          </div>
          <div className="om-capability-section">
            <h3>{t('Company')}</h3>
            <nav className="om-capability-list" aria-label={t('Company')}>
              {footerCompanyLinks.map(link => (
                <a key={link.label} className="om-capability-ext-link" href={link.href ?? openDesignSiteUrl(locale, link.path!)} target="_blank" rel="noopener noreferrer">{t(link.label)}</a>
              ))}
            </nav>
          </div>
        </div>
      </div>
    </div>
    <div className="om-capability-legal">
      <p className="om-capability-copyright" lang="en">
        <span>© 2026 Powerformer, Inc.</span>
        {!cloudDiskless && <>
          <span className="om-capability-dot" aria-hidden="true"> · </span>
          <a href={`${GITHUB_REPOSITORY}/blob/main/LICENSE`} target="_blank" rel="noopener noreferrer">Apache-2.0</a>
        </>}
      </p>
      <nav className="om-capability-legal-links" aria-label={t('Legal and policy links')}>
        {footerBarLegalLinks.map((link, index) => (
          <span className="om-capability-legal-item" key={link.label}>
            {index > 0 && <span className="om-capability-dot" aria-hidden="true">·</span>}
            <a href={footerLegalHref(locale, link.path)} target="_blank" rel="noopener noreferrer">{t(link.label)}</a>
          </span>
        ))}
      </nav>
    </div>
  </div></footer>;
});
