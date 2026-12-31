import type { Translate } from '../i18n/I18n';
import { DEFAULT_PERSONAL_AGENT_NAME } from '../../../shared/personal-agent';
import type { SettingsSection, WorkspacePage } from './workspacePageRouting';

export function resolveWorkspaceActivePage(
  page: WorkspacePage,
  settings: SettingsSection | null,
  assetsOpen: boolean,
  skillsOpen: boolean,
  templatesPage: boolean,
): string {
  if (settings) return `settings:${settings}`;
  if (page.odi) return 'odi';
  if (assetsOpen) return 'assets';
  if (skillsOpen) return 'skills';
  if (page.plugins) return 'plugins';
  if (templatesPage) return 'templates';
  if (page.notFound) return 'not_found';
  if (page.assetAccess) return 'asset_access';
  if (page.specialty?.id === 'tv') return 'tv';
  if (page.specialty?.id === 'game') return 'game';
  if (page.superAgent) return 'agent';
  if (page.scenario) return `scenario:${page.scenario}`;
  if (page.scenarioHub) return 'scenario_hub';
  if (page.workflowApps) return 'apps';
  if (page.cinemaLanding) return 'cinema';
  if (page.motion) return 'motion';
  if (page.explore) return 'explore';
  if (page.htmlCommunity) return 'html_community';
  if (page.profile) return 'profile';
  if (page.modelOverview) return 'model_overview';
  if (page.modelHub) return 'model_hub';
  if (page.designScene) return 'design_scene';
  if (page.shortDrama) return 'short_drama';
  if (page.studio) return 'creative_studio';
  return 'editor';
}

export function resolveCollapsedPageTitle(params: {
  navPage: WorkspacePage;
  navSettings: SettingsSection | null;
  navTemplatesPage: boolean;
  navCurrentPage: string | null;
  navDesignWorkflow: boolean;
  navEditorActive: boolean;
  t: Translate;
}): string | null | undefined {
  const { navPage, navSettings, navTemplatesPage, navCurrentPage, navDesignWorkflow, navEditorActive, t } = params;
  if (navSettings === 'brand-kit') return t('Library');
  if (navSettings) return t('Settings');
  if (navPage.odi && !navSettings && !navTemplatesPage) return DEFAULT_PERSONAL_AGENT_NAME;
  if (navPage.assets && !navSettings && !navTemplatesPage) return t('Library');
  if (navPage.modelHub) return t('Model Hub');
  if (navPage.modelOverview) return t('Models');
  if (navCurrentPage === 'html-community') return navPage.workspaceRail ? t('HTML Community') : t('HTML Hub', undefined, 'home nav');
  if (navCurrentPage === 'profile') return t('My Profile');
  if (navCurrentPage === 'explore') return t('Explore');
  if (navCurrentPage === 'mcp') return 'MCP';
  if (navCurrentPage === 'plugins') return t('Plugins');
  if (navDesignWorkflow) return t('Design Studio');
  if (navPage.scenario || navPage.scenarioHub) return t('Marketing Studio');
  if (navPage.specialty) return t(navPage.specialty.title);
  if (navPage.motion || navEditorActive) return t('Motion Studio');
  if (navPage.designScene) return t('Design Studio');
  if (navPage.shortDrama) return t('Short Drama Studio');
  if (navPage.cinemaLanding) return t('Cinema Studio');
  if (navPage.studio) {
    const modality = navPage.studio.scene.modality;
    return t(modality === 'image' ? 'Image' : modality === 'video' ? 'Video' : 'Audio');
  }
  if (navCurrentPage === 'agent') {
    if (navPage.superAgentChat) return undefined;
    if (navPage.superAgentMode === 'game') return t('Game Studio');
    if (navPage.superAgentMode === 'motion') return t('Motion Studio');
    if (navPage.superAgentMode === 'design') return t('Design Studio');
    return null;
  }
  return undefined;
}
