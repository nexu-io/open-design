import { exploreCommunities } from '../../../shared/studio-catalog';
import { useI18n } from '../i18n/I18n';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { isDesktopApp } from '../utils/platformHost';
import { restoreWorkspaceSource, type WorkspaceSource } from '../utils/workspaceHistory';
import { findScenarioRouting, modelHubLatestModel } from './routingMeta';
import { settingsSectionLabel } from './settingsMeta';
import { readWorkspacePage, type WorkspacePage } from './workspacePageRouting';
import { RiArrowRightSLine } from 'open-design-ui/icons';

export function isSeedanceFromCreate(page: WorkspacePage, source: WorkspaceSource) {
  if (!page.studio?.workspaceRail || page.studioTab !== 'community' || page.communityHub !== 'seedance-2-6') return false;
  const url = new URL(source.href);
  return Boolean(readWorkspacePage(url.search, url.hash, url.pathname).superAgent);
}

function sourceLabel(href: string, cloudDiskless: boolean, openDesignBrand: boolean): string {
  const url = new URL(href);
  const page = readWorkspacePage(url.search, url.hash, url.pathname);
  if (page.creators) return 'Creators';
  if (page.templates || page.template) return 'Template library';
  if (page.settings === 'mcp') return 'MCP';
  if (page.settings === 'brand-kit') return 'Brand Kit';
  if (page.settings) return settingsSectionLabel(page.settings, undefined, undefined, cloudDiskless, openDesignBrand);
  if (page.scenario) return findScenarioRouting(page.scenario)?.title ?? 'Workflows';
  if (page.scenarioHub) return 'Workflows';
  if (page.studio) return page.studio.scene.label;
  if (page.designScene) return 'Design Studio';
  if (page.modelHub) return modelHubLatestModel(page.modelHub) ?? 'Model details';
  if (page.modelOverview) return 'Model details';
  if (page.specialty) return page.specialty.title;
  if (page.motion || (page.superAgent && !page.superAgentChat && page.superAgentMode === 'motion')) return 'Motion Studio';
  if (page.skills) return 'Skills';
  if (page.assets) return 'Workspace assets';
  if (page.explore) return exploreCommunities.find(community => community.id === page.community)?.label ?? 'Explore';
  return 'Editor';
}

export function WorkspaceBreadcrumb({ source, destination }: { source: WorkspaceSource; destination: string }) {
  const { t } = useI18n();
  const cloudDiskless = useCloudDisklessMode();
  const openDesignBrand = cloudDiskless || isDesktopApp();
  return <nav className="om-workspace-breadcrumb om-breadcrumb" aria-label={t('Breadcrumb')}>
    <a className="om-text-link" href={source.href} onClick={event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (restoreWorkspaceSource(source)) event.preventDefault();
    }}>{t(sourceLabel(source.href, cloudDiskless, openDesignBrand))}</a>
    <RiArrowRightSLine size={14} aria-hidden="true" />
    <span aria-current="page">{destination}</span>
  </nav>;
}
