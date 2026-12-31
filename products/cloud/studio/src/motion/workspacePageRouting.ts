import { isCloudFeatureEnabled } from '../utils/cloudFeatures';
import { tvRoute } from '../../../shared/tv-route';
import { localizedHtmlCommunityPath, parseLocalizedHtmlCommunityPath } from '../../../shared/localized-html-community';
import { htmlCommunityAvailable } from '../utils/htmlCommunityAvailable';
import type { CapabilityDefinition } from '../../../shared/capability-registry';
import { findTemplateCollection, type TemplateCollection } from './templateCollectionRoutes';
import { skillCategories, type SkillCategory } from './skillCategories';
import { normalizeDesignScenario, type DesignScenarioId } from '../../../shared/design-project';
import { isSuperAgentDesignModule, type SuperAgentDesignModuleId } from '../../../shared/super-agent-shell';
import { editorProjectIdFromPath, gameBookmarkRedirect, isNotFoundSpaPath, isStandaloneSpaPath, isSpaRoutePath, spaPathnameToSearch } from '../../../shared/spa-routes';
import { workspacePageName, type ProviderSetupEntry } from '../../../shared/workspace-url';
import { isValidProjectId, parseProjectIdFromHash } from '../utils/projectRouting';
import { mcpClients, type McpClient } from './mcpClients';
import { exploreCommunities, findLandingScene, findMediaStudio, findTechniqueStudio, type ExploreCommunity, type TechniqueStudio, type StudioScene } from '../../../shared/studio-catalog';
import { hasStudioHome, isStudioTechnique, sceneDestination, studioDestination, type StudioDestination } from './studioDestinations';
import { findSoundTab, isExtendedSoundTab, type SoundTabId } from './soundTabMeta';
import type { ScenarioCategory, ScenarioId } from '../../../shared/scenarios';
import {
  BLACK_FRIDAY_SKILL_IDS,
  cinemaTemplateScene,
  findScenarioCategoryId,
  findScenarioRouting,
  findScenarioStepId,
} from './routingMeta';
import { isLocalizedModelHubSlug, localizedModelHubPath, localizedModelHubRedirect, parseLocalizedModelHubPath } from '../../../shared/localized-model-hub';
import { readLocale } from '../i18n/localePreference';
import { resolveModelHubRoute } from './modelHubRoutes';
import { findMediaShowcaseHubTarget, type MediaShowcaseHubId } from './mediaHubTargets';
import { studioHref, studioPathname } from '../utils/publicBase';

const scenarioRunUuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

/** Legacy image URLs parsed for compatibility and rewritten to `/create/:scene`. */
export function isLegacyWorkspaceHref(search: string, page: WorkspacePage, pathname = '') {
  pathname = studioPathname(pathname);
  const effectiveSearch = pathname && pathname !== '/' ? spaPathnameToSearch(pathname, search) : search;
  const query = new URLSearchParams(effectiveSearch);
  const pageName = query.get('page');
  return Boolean(page.studio?.landing)
    && (pageName === 'design' || (pageName === 'create' && query.get('scene') === 'character'));
}

/**
 * Model hub URLs that parse to a different address than the one typed: a bare `/model-hub`,
 * a category word (`/model-hub/image`), or an id no hub owns. The shell rewrites them in place.
 */
export function isUnsettledModelHubHref(search: string, hash = '', pathname = '') {
  pathname = studioPathname(pathname);
  const effectiveSearch = pathname && pathname !== '/' ? spaPathnameToSearch(pathname, search) : search;
  const query = new URLSearchParams(effectiveSearch);
  if (workspacePageName(query, hash) !== 'model-hub') return false;
  const hub = query.get('hub');
  return !hub || resolveModelHubRoute(hub) !== hub;
}

/** Canonical application pages live in semantic pathnames; `#project/<id>` remains owned by the editor. */
export const settingsSections = ['account', 'subscription', 'providers', 'models', 'local', 'general', 'appearance', 'privacy', 'about', 'help', 'mcp', 'channels', 'brand-kit'] as const;
export type SettingsSection = typeof settingsSections[number];
export type ExploreFilters = { community: ExploreCommunity['id'] | null; medium: StudioScene['modality'] | null };
export { findTemplateCollection, type TemplateCollection } from './templateCollectionRoutes';
const defaultDesignScene = 'prototype';
export type DesignSceneTarget = DesignScenarioId | 'projects';
export type ScenarioWorkspaceMode = 'studio' | 'manual' | 'agent';
const superAgentModes = ['game', 'design', 'research', 'visualization', 'coding', 'image', 'motion', 'tv', 'audio', 'media', 'deck', 'document', 'website'] as const;
export type SuperAgentRouteMode = typeof superAgentModes[number];
export type StudioRouteTab = 'guide' | 'library' | 'community';
export type ProfileRouteTab = 'links' | 'saved' | 'following';

function directOdiOrChannelsPath(pathname: string): 'odi' | 'channels' | null {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/odi') return 'odi';
  if (normalized === '/channels') return 'channels';
  return null;
}

export function supportsStudioCommunity(studio: StudioDestination | null | undefined): boolean {
  return Boolean(
    studio
    && ((studio.studio.id === 'design' && studio.scene.modality === 'image')
      || (studio.studio.id === 'cinema' && studio.scene.modality === 'video')),
  );
}

export type WorkspacePage = ExploreFilters & { notFound: boolean; assetAccess?: boolean; assetAccessReason?: 'signin' | 'unavailable'; assetAccessReturnTo?: string | null; htmlCommunity?: boolean; htmlCommunityItem?: string | null; htmlCommunityTopic?: string | null; profile?: boolean; profileTab?: ProfileRouteTab | null; odi?: boolean; templateIndustry?: string; motion: boolean; superAgent: boolean; superAgentChat: string | null; superAgentMode?: SuperAgentRouteMode | null; superAgentDesignModule?: SuperAgentDesignModuleId | null; shortDrama?: true; cinemaLanding?: true; cinemaTemplate?: string | null; designScene?: DesignSceneTarget | null; designProject?: string | null; soundTab?: SoundTabId | null; studioTab?: StudioRouteTab | null; communityHub?: MediaShowcaseHubId | null; specialty: TechniqueStudio | null; tvPath?: string | null; gameId?: string | null; gamePublicationId?: string; gameTemplates?: boolean; gameNews?: boolean; assetId: string | null; assetVersion: string | null; explore: boolean; workspaceRail?: boolean; scenarioHub: boolean; scenarioCategory: ScenarioCategory | null; scenario: ScenarioId | null; scenarioEntry?: 'design'; scenarioRun: string | null; scenarioStep: string | null; scenarioMode: ScenarioWorkspaceMode | null; workflowApps?: boolean; workflowAppSlug?: string | null; studio: StudioDestination | null; settings: SettingsSection | null; assets: boolean; skills: boolean; plugins: boolean; skillCategory: SkillCategory | null; skill: string | null; templates: boolean; templateCollection: TemplateCollection | null; modelOverview: string | null; modelHub: string | null; creators: boolean; creator: string | null; mcpInSettings: boolean; mcpExample?: string | null; client: McpClient; setup: 'agent' | 'manual'; provider: string | null; template: string | null; brandKit: string | null };

export function changesWorkspaceDestination(patch: Partial<WorkspacePage>): boolean {
  return ['notFound', 'assetAccess', 'odi', 'superAgent', 'explore', 'htmlCommunity', 'profile', 'motion', 'shortDrama', 'cinemaLanding', 'designScene', 'scenario', 'scenarioHub', 'workflowApps', 'studio', 'modelOverview', 'modelHub', 'specialty', 'assets', 'skills', 'plugins', 'settings'].some(key => key in patch);
}

export function unresolvedCreateSceneId(search: string, hash = '', pathname = ''): string | null {
  const effectiveSearch = pathname && pathname !== '/' ? spaPathnameToSearch(pathname, search) : search;
  const query = new URLSearchParams(effectiveSearch);
  if (workspacePageName(query, hash) !== 'create') return null;
  const sceneId = query.get('scene');
  if (!sceneId || findLandingScene(sceneId)) return null;
  return sceneId;
}

export function readWorkspacePage(search: string, hash = '', pathname = '', capabilities?: readonly CapabilityDefinition[]): WorkspacePage {
  // Route tables use internal paths; a merged-site page prefix is removed first.
  pathname = studioPathname(pathname);
  const rawPageParam = (!pathname || pathname === '/') ? new URLSearchParams(search).get('page') : null;
  const directRoute = directOdiOrChannelsPath(pathname)
    ?? (rawPageParam === 'odi' || rawPageParam === 'channels' ? rawPageParam : null);
  const runtimeCreateRoute = capabilities && unresolvedCreateSceneId(search, hash, pathname)
    && isStandaloneSpaPath(pathname, search, hash, capabilities);
  if (!directRoute && !runtimeCreateRoute && isNotFoundSpaPath(pathname, search, hash, htmlCommunityAvailable())) {
    return {
      notFound: true,
      odi: false,
      motion: false,
      superAgent: false,
      superAgentChat: null,
      modelOverview: null,
      modelHub: null,
      creators: false,
      creator: null,
      specialty: null,
      community: null,
      medium: null,
      assetId: null,
      assetVersion: null,
      explore: false,
      scenarioHub: false,
      scenarioCategory: null,
      scenario: null,
      scenarioRun: null,
      scenarioStep: null,
      scenarioMode: null,
      workflowApps: false,
      workflowAppSlug: null,
      studio: null,
      settings: null,
      brandKit: null,
      assets: false,
      skills: false,
      plugins: false,
      skillCategory: null,
      skill: null,
      templates: false,
      templateCollection: null,
      mcpInSettings: false,
      mcpExample: null,
      client: 'codex',
      setup: 'agent',
      provider: null,
      template: null,
    };
  }
  const effectiveSearch = directRoute
    ? search
    : (pathname && pathname !== '/' ? spaPathnameToSearch(pathname, search) : search);
  const query = new URLSearchParams(effectiveSearch);
  const section = query.get('section');
  const normalizedSection = section === 'billing' ? 'subscription' : section;
  const rawQueryPage = query.get('page');
  const requestedPage = directRoute ?? (rawQueryPage === 'odi' || rawQueryPage === 'channels' ? rawQueryPage : workspacePageName(query, hash));
  // Map deep links before choosing a lazy page, including TV scene and canvas paths.
  const disabledTvRoute = requestedPage === 'tv' && !isCloudFeatureEnabled('opentvCloud');
  const page = disabledTvRoute ? 'short-drama' : requestedPage;
  const odi = page === 'odi';
  const settings = page === 'channels' ? 'channels' : page === 'brand-kit' ? 'brand-kit' : page === 'mcp' ? 'mcp' : page === 'settings'
    ? settingsSections.find(value => value === normalizedSection) ?? 'general' : null;
  const sceneId = query.get('scene'), model = query.get('model') || null;
  const normalizedDesignScene = normalizeDesignScenario(sceneId);
  const rawDesignProject = page === 'design' ? query.get('designProject') || null : null;
  const isDesignHtmlScene = page === 'design' && (!sceneId || Boolean(normalizedDesignScene) || sceneId === 'projects' || Boolean(rawDesignProject));
  const designScene: DesignSceneTarget | null = !isDesignHtmlScene ? null
    : normalizedDesignScene ?? (sceneId === 'projects' || rawDesignProject ? 'projects' : defaultDesignScene);
  const designProject = isDesignHtmlScene ? rawDesignProject : null;
  const matchedScenario = page === 'scenario' ? findScenarioRouting(query.get('scenario')) : undefined;
  const scenario: ScenarioId | null = matchedScenario?.id ?? null;
  const designEntry = scenario === 'design-full-chain' && query.get('entry') === 'design';
  const scenarioHub = page === 'scenarios' || (page === 'scenario' && !matchedScenario);
  const scenarioCategory: ScenarioCategory | null = scenarioHub
    ? findScenarioCategoryId(query.get('category')) : null;
  const rawRun = matchedScenario ? query.get('run') : null;
  const scenarioRun = rawRun && scenarioRunUuidPattern.test(rawRun) ? rawRun : null;
  const scenarioStep = matchedScenario ? findScenarioStepId(matchedScenario, query.get('step')) : null;
  const rawMode = matchedScenario ? query.get('mode') : null;
  const scenarioMode: ScenarioWorkspaceMode | null =
    rawMode === 'agent' || rawMode === 'manual' || rawMode === 'studio' ? rawMode : null;
  const cinemaLanding = page === 'cinema' && !sceneId && !model;
  const rawCinemaTemplate = page === 'cinema' || page === 'create' ? query.get('cinemaTemplate') : null;
  const cinemaTemplate = rawCinemaTemplate && cinemaTemplateScene(rawCinemaTemplate) === sceneId ? rawCinemaTemplate : undefined;
  const isAudioTab = page === 'audio';
  const extendedSoundTab = (page === 'sound' || isAudioTab) && isExtendedSoundTab(sceneId) ? findSoundTab(sceneId) : undefined;
  const collection = findTechniqueStudio(page);
  const studioKind = collection?.scenes.some(id => id === sceneId) ? collection
    : isDesignHtmlScene || cinemaLanding ? undefined : findMediaStudio(isAudioTab ? 'sound' : page);
  // Bookmarked Design Studio image links open the unified Image editor; HTML design scenarios keep their own page.
  const requestedDesignScene = page === 'design' && !isDesignHtmlScene ? findLandingScene(sceneId, capabilities) : undefined;
  const legacyDesignImage = page === 'design' && !isDesignHtmlScene
    ? (requestedDesignScene && findMediaStudio('design')!.scenes.some(id => id === requestedDesignScene.id)
      ? requestedDesignScene
      : findLandingScene('text-to-image'))
    : undefined;
  const landing = page === 'create' ? findLandingScene(sceneId, capabilities) : legacyDesignImage;
  const home = Boolean(!landing && studioKind && hasStudioHome(studioKind) && query.get('home') === '1');
  const studio: StudioDestination | null = landing ? sceneDestination(landing, null, model)
    : studioKind ? { ...studioDestination(studioKind, extendedSoundTab?.backingScene ?? sceneId, model, capabilities), ...(home ? { home: true as const } : {}), ...(isAudioTab && !home ? { mediaTab: true as const } : {}) } : null;
  const templates = query.get('templates') === '1';
  const workspaceRail = page === 'html'
    || (query.get('entry') === 'workspace'
      && (templates || page === 'explore' || page === 'model-hub' || page === 'skills' || page === 'mcp' || cinemaLanding || studio?.studio.surface === 'media'));
  if (studio && workspaceRail) {
    studio.workspaceRail = true;
  }
  const specialty = studio ? null : collection ?? null;
  const community = exploreCommunities.find(item => item.id === query.get('community'))?.id ?? null;
  const medium = (['image', 'video', 'audio'] as const).find(value => value === query.get('medium')) ?? null;
  const skill = query.get('skill') || null;
  const creators = templates && query.get('view') === 'creators';
  const templateCollection = templates && !creators ? findTemplateCollection(query.get('collection')) : null;
  const templateIndustry = templateCollection?.startsWith('purpose:') && query.get('industry')?.trim();
  const selectedSkill = templateCollection === 'black-friday' ? BLACK_FRIDAY_SKILL_IDS.find(id => id === skill) ?? null
    : page === 'skills' || page === 'plugins' || collection?.techniques.some(id => id === skill) || (landing && isStudioTechnique(skill)) ? skill : null;
  const isLegacyApiLink = query.get('page') === 'api';
  const rawSuperAgentMode = page === 'agent'
    ? (query.get('mode') ?? (isLegacyApiLink ? 'game' : null))
    : null;
  const superAgentMode: SuperAgentRouteMode | null =
    rawSuperAgentMode === 'tv' && !isCloudFeatureEnabled('opentvCloud') ? null
      : superAgentModes.find(value => value === rawSuperAgentMode) ?? null;
  const rawSuperAgentDesignModule = page === 'agent' && superAgentMode === 'design' ? query.get('scene') : null;
  const superAgentDesignModule: SuperAgentDesignModuleId | null =
    isSuperAgentDesignModule(rawSuperAgentDesignModule) ? rawSuperAgentDesignModule : null;
  const isGameRoute = specialty?.id === 'game' || (page === 'agent' && superAgentMode === 'game');
  const tvPath = specialty?.id === 'tv' ? tvRoute(query.get('tvPath'), query).path : null;
  const gameId = isGameRoute
    ? query.get('game') || query.get('id') || null
    : null;
  const gamePublicationId = gameId && specialty?.id === 'game' ? query.get('templatePublicationId') : null;
  const gameView = isGameRoute && !gameId ? query.get('view') : null;
  const gameTemplates = gameView === 'templates';
  const gameNews = gameView === 'news';
  // Hubs have no index page of their own: Explore lists them, so a bare or unknown hub URL lands there.
  const modelHub = page === 'model-hub' ? resolveModelHubRoute(query.get('hub')) : null;
  const modelHubIndex = page === 'model-hub' && !modelHub;
  const rawStudioTab = query.get('tab');
  const studioTab: StudioRouteTab | null = supportsStudioCommunity(studio)
    && (rawStudioTab === 'guide' || rawStudioTab === 'library' || rawStudioTab === 'community')
    ? rawStudioTab
    : null;
  const rawCommunityHub = studioTab === 'community' ? findMediaShowcaseHubTarget(query.get('hub')) : undefined;
  const communityHub: MediaShowcaseHubId | null = rawCommunityHub && studio && rawCommunityHub.modality === studio.scene.modality
    ? rawCommunityHub.id
    : null;
  const rawProfileTab = query.get('tab');
  const profileTab: ProfileRouteTab | null = page === 'profile' && (rawProfileTab === 'links' || rawProfileTab === 'saved' || rawProfileTab === 'following')
    ? rawProfileTab
    : null;
  const htmlCommunityItem = page === 'html' ? (query.get('item') || null) : null;
  const htmlCommunityTopic = page === 'html' ? (query.get('topic')?.trim() || null) : null;
  const assetAccess = page === 'asset-access';
  const assetAccessReason: 'signin' | 'unavailable' | undefined = assetAccess
    ? (query.get('reason') === 'signin' ? 'signin' : 'unavailable')
    : undefined;
  const assetAccessReturnTo = assetAccess ? (query.get('returnTo') || null) : null;
  return { notFound: false, ...(assetAccess ? { assetAccess: true, assetAccessReason, assetAccessReturnTo } : {}), ...(page === 'html' ? { htmlCommunity: true } : {}), ...(htmlCommunityItem ? { htmlCommunityItem } : {}), ...(htmlCommunityTopic ? { htmlCommunityTopic } : {}), ...(page === 'profile' ? { profile: true } : {}), ...(profileTab ? { profileTab } : {}), ...(odi ? { odi: true } : {}), ...(page === 'short-drama' && { shortDrama: true }), motion: page === 'motion', superAgent: page === 'agent', superAgentChat: page === 'agent' ? query.get('chat') || null : null, ...(superAgentMode ? { superAgentMode } : {}), ...(superAgentDesignModule ? { superAgentDesignModule } : {}), ...(cinemaLanding && { cinemaLanding: true }), ...(cinemaTemplate && { cinemaTemplate }),
    ...(designScene ? { designScene } : {}), ...(designProject ? { designProject } : {}), ...(extendedSoundTab ? { soundTab: extendedSoundTab.id } : {}),
    ...(studioTab ? { studioTab } : {}), ...(communityHub ? { communityHub } : {}),
    ...(workspaceRail ? { workspaceRail: true } : {}),
    modelOverview: page === 'model' ? model : null, modelHub, creators, creator: creators ? query.get('creator')?.trim() || null : null, specialty, ...(tvPath && tvPath !== '/' ? { tvPath } : {}), ...(gameId ? { gameId } : {}), ...(gamePublicationId ? { gamePublicationId } : {}), ...(gameTemplates ? { gameTemplates } : {}), ...(gameNews ? { gameNews } : {}), community, medium, assetId: page === 'assets' ? query.get('asset') || null : null,
    assetVersion: page === 'assets' && query.get('asset') ? query.get('version') || null : null, explore: page === 'explore' || modelHubIndex, scenarioHub, scenarioCategory, scenario, ...(designEntry && { scenarioEntry: 'design' as const }), scenarioRun, scenarioStep, scenarioMode, ...(page === 'apps' ? { workflowApps: true, workflowAppSlug: query.get('appSlug')?.trim() || null } : {}), studio, settings, brandKit: settings === 'brand-kit' ? query.get('kit') || null : null, assets: page === 'assets', skills: page === 'skills', plugins: page === 'plugins', skillCategory: page === 'skills' ? skillCategories.find(value => value === (query.get('category') ?? query.get('skillCategory'))) ?? null : null, skill: selectedSkill, templates, templateCollection,
    ...(templateIndustry && { templateIndustry }), mcpInSettings: page === 'settings' && settings === 'mcp',
    mcpExample: settings === 'mcp' ? query.get('example') : null,
    client: mcpClients.find(value => value.id === query.get('host'))?.id ?? 'codex',
    setup: query.get('setup') === 'manual' ? 'manual' : 'agent',
    provider: settings === 'providers' ? query.get('provider') || null : null,
    template: (disabledTvRoute || specialty?.id === 'tv') && !templates ? null : query.get('template') || null };
}

export type WorkspacePagePatch = Partial<WorkspacePage> & {
  /** Set by a Studio entry click. Inferred and restored routes do not imply a choice. */
  selectedAgentMode?: SuperAgentRouteMode;
  entryFrom?: ProviderSetupEntry | null;
};

export {
  motionStudioEntry,
  resolveAgentModeRoutePatch,
  resolveStudioEntryPatch,
  shouldDeferSuperAgentHandoffAnnounce,
  type StudioRouteFlags,
} from './studioEntryRouting';

export function workspacePageHref(
  href: string,
  patch: WorkspacePagePatch,
  capabilities?: readonly CapabilityDefinition[],
): string {
  // Takes either the address bar href or an internal one and always returns an internal href; the browser exits
  // (router basename, History, anchors) add the merged-site page prefix.
  const url = new URL(studioHref(href)), current = readWorkspacePage(url.search, url.hash, url.pathname, capabilities), page = { ...current, ...patch };
  const originalPathname = url.pathname;
  if (Object.keys(patch).length === 0) {
    const gameTarget = gameBookmarkRedirect(originalPathname, url.search, url.hash);
    if (gameTarget) return gameTarget;
    const redirect = localizedModelHubRedirect(originalPathname, url.search, url.hash, readLocale());
    if (redirect) return redirect;
  }
  const pathProject = editorProjectIdFromPath(originalPathname);
  const rawRetainedProject = pathProject ?? url.searchParams.get('project') ?? parseProjectIdFromHash(url.hash);
  const retainedProject = rawRetainedProject && isValidProjectId(rawRetainedProject) ? rawRetainedProject : null;
  const isDirectRoute = directOdiOrChannelsPath(originalPathname) !== null;
  const isSpaRoute = originalPathname !== '/' && (isDirectRoute || isSpaRoutePath(originalPathname, htmlCommunityAvailable()));
  const currentSearchPage = new URLSearchParams(
    isDirectRoute ? url.search : (isSpaRoute ? spaPathnameToSearch(originalPathname, url.search) : url.search),
  ).get('page');
  if (isSpaRoute) url.pathname = '/';
  if (current.templates || page.templates) url.searchParams.delete('industry');
  // `community=real` is not an Explore community: it switches the game Community tab to recorded counts only, for
  // checking, and has to survive navigation (for example the root page redirecting to the game page).
  const realCommunityCounts = url.searchParams.get('community') === 'real';
  for (const key of ['page', 'home', 'section', 'templates', 'host', 'setup', 'provider', 'template', 'skill', 'skillCategory', 'kit', 'community', 'medium', 'collection', 'hub', 'tab', 'item', 'topic', 'designProject', 'cinemaTemplate', 'scenario', 'run', 'step', 'mode', 'story', 'category', 'entry', 'appSlug']) url.searchParams.delete(key);
  if (current.tvPath) {
    new URLSearchParams(tvRoute(current.tvPath).search).forEach((_, key) => url.searchParams.delete(key));
  }
  if (realCommunityCounts) url.searchParams.set('community', 'real');
  if (current.settings === 'mcp' || page.settings === 'mcp') url.searchParams.delete('example');
  if (current.settings === 'channels' && page.settings !== 'channels') {
    url.searchParams.delete('channelId');
    url.searchParams.delete('pairingCode');
  }
  if (currentSearchPage === 'api') url.searchParams.delete('tool');
  if (current.creators || page.creators) { url.searchParams.delete('view'); url.searchParams.delete('creator'); }
  if (current.assets || page.assets) { url.searchParams.delete('asset'); url.searchParams.delete('version'); }
  if (current.assetAccess || page.assetAccess) { url.searchParams.delete('reason'); url.searchParams.delete('returnTo'); }
  if (current.superAgent || page.superAgent) {
    url.searchParams.delete('chat');
    url.searchParams.delete('scene');
  }
  if (current.studio || current.specialty || current.designScene || page.studio || page.designScene || currentSearchPage === 'create' || currentSearchPage === 'model') {
    url.searchParams.delete('scene');
    url.searchParams.delete('model');
  }
  // A primary destination replaces its peers. Overlay and detail patches retain their parent.
  if (changesWorkspaceDestination(patch)) {
    page.notFound = Boolean(patch.notFound);
    page.assetAccess = Boolean(patch.assetAccess);
    page.assetAccessReason = page.assetAccess ? (patch.assetAccessReason ?? 'unavailable') : undefined;
    page.assetAccessReturnTo = page.assetAccess ? (patch.assetAccessReturnTo ?? null) : null;
    page.odi = Boolean(patch.odi);
    page.motion = Boolean(patch.motion);
    page.superAgent = Boolean(patch.superAgent);
    page.superAgentChat = page.superAgent ? (patch.superAgentChat ?? null) : null;
    page.superAgentMode = page.superAgent ? (patch.superAgentMode ?? null) : null;
    page.superAgentDesignModule = page.superAgent && page.superAgentMode === 'design'
      ? (patch.superAgentDesignModule ?? null)
      : null;
    page.shortDrama = patch.shortDrama;
    page.cinemaLanding = patch.cinemaLanding;
    page.cinemaTemplate = patch.cinemaTemplate ?? null;
    page.designScene = patch.designScene ?? null;
    page.designProject = patch.designScene ? (patch.designProject ?? null) : null;
    page.explore = Boolean(patch.explore);
    page.htmlCommunity = Boolean(patch.htmlCommunity);
    page.htmlCommunityItem = page.htmlCommunity ? (patch.htmlCommunityItem ?? null) : null;
    page.htmlCommunityTopic = page.htmlCommunity ? (patch.htmlCommunityTopic ?? null) : null;
    page.profile = Boolean(patch.profile);
    page.profileTab = page.profile ? (patch.profileTab ?? null) : null;
    // Keep explicit workspace entry context for Explore return links independently of the shell layout.
    const fromWorkspace = patch.workspaceRail || currentSearchPage === 'agent' || current.workspaceRail;
    page.workspaceRail = Boolean(
      page.htmlCommunity
      || ((page.explore || (patch.settings === 'mcp' && !patch.mcpInSettings)) && patch.workspaceRail)
      || patch.studio?.workspaceRail
      || (fromWorkspace && (patch.modelHub || patch.cinemaLanding || patch.skills || patch.studio?.studio.surface === 'media')),
    );
    page.scenarioHub = Boolean(patch.scenarioHub);
    page.scenarioCategory = patch.scenarioHub ? (patch.scenarioCategory ?? null) : null;
    page.scenario = patch.scenario ?? null;
    page.scenarioEntry = patch.scenario === 'design-full-chain' ? patch.scenarioEntry : undefined;
    page.scenarioRun = patch.scenario ? (patch.scenarioRun ?? null) : null;
    page.scenarioStep = patch.scenario ? (patch.scenarioStep ?? null) : null;
    page.scenarioMode = patch.scenario ? (patch.scenarioMode ?? null) : null;
    page.workflowApps = Boolean(patch.workflowApps);
    page.workflowAppSlug = page.workflowApps ? (patch.workflowAppSlug ?? null) : null;
    const sameStudioScene = Boolean(
      patch.studio
      && current.studio
      && patch.studio.studio.id === current.studio.studio.id
      && patch.studio.scene.id === current.studio.scene.id
      && Boolean(patch.studio.landing) === Boolean(current.studio.landing)
      && !('studioTab' in patch),
    );
    page.studio = patch.studio ?? null;
    page.soundTab = page.studio?.studio.id === 'sound' && !page.studio.landing && isExtendedSoundTab(patch.soundTab) ? patch.soundTab : null;
    const nextStudioTab = supportsStudioCommunity(page.studio)
      ? ('studioTab' in patch ? (patch.studioTab ?? null) : sameStudioScene ? (current.studioTab ?? null) : null)
      : null;
    page.studioTab = nextStudioTab;
    const candidateHub = nextStudioTab === 'community'
      ? ('communityHub' in patch ? (patch.communityHub ?? null) : sameStudioScene ? (current.communityHub ?? null) : null)
      : null;
    const matchedCommunityHub = findMediaShowcaseHubTarget(candidateHub);
    page.communityHub = matchedCommunityHub && matchedCommunityHub.modality === page.studio?.scene.modality
      ? matchedCommunityHub.id
      : null;
    page.modelOverview = patch.modelOverview ?? null;
    page.modelHub = patch.modelHub ?? null;
    page.specialty = patch.specialty ?? null;
    page.tvPath = page.specialty?.id === 'tv' ? (patch.tvPath ?? null) : null;
    page.gameId = (page.specialty?.id === 'game' || (page.superAgent && page.superAgentMode === 'game'))
      ? (patch.gameId ?? null)
      : null;
    page.gameTemplates = patch.gameTemplates;
    page.gameNews = patch.gameNews;
    page.assets = Boolean(patch.assets);
    page.skills = Boolean(patch.skills);
    page.plugins = Boolean(patch.plugins);
    page.settings = patch.settings ?? null;
    page.mcpInSettings = page.settings === 'mcp' && Boolean(patch.mcpInSettings);
  } else if ('soundTab' in patch || 'studioTab' in patch || 'communityHub' in patch || 'gameId' in patch || 'superAgentMode' in patch || 'superAgentDesignModule' in patch) {
    if ('soundTab' in patch) {
      page.soundTab = page.studio?.studio.id === 'sound' && !page.studio.landing && isExtendedSoundTab(patch.soundTab) ? patch.soundTab : null;
    }
    if ('studioTab' in patch || 'communityHub' in patch) {
      const nextStudioTab = supportsStudioCommunity(page.studio)
        ? ('studioTab' in patch ? (patch.studioTab ?? null) : (page.studioTab ?? null))
        : null;
      page.studioTab = nextStudioTab;
      const candidateHub = nextStudioTab === 'community'
        ? ('communityHub' in patch ? (patch.communityHub ?? null) : (page.communityHub ?? null))
        : null;
      const matchedCommunityHub = findMediaShowcaseHubTarget(candidateHub);
      page.communityHub = matchedCommunityHub && matchedCommunityHub.modality === page.studio?.scene.modality
        ? matchedCommunityHub.id
        : null;
    }
    if ('superAgentMode' in patch) {
      page.superAgentMode = page.superAgent ? (patch.superAgentMode ?? null) : null;
      if (page.superAgentMode !== 'design') page.superAgentDesignModule = null;
      if (page.superAgentMode !== 'game' && page.specialty?.id !== 'game') page.gameId = null;
    }
    if ('gameId' in patch) {
      page.gameId = (page.specialty?.id === 'game' || (page.superAgent && page.superAgentMode === 'game'))
        ? (patch.gameId ?? null)
        : null;
    }
    if ('superAgentDesignModule' in patch) {
      page.superAgentDesignModule = page.superAgent && page.superAgentMode === 'design'
        ? (patch.superAgentDesignModule ?? null)
        : null;
    }
  }
  if (!changesWorkspaceDestination(patch) && ('gameNews' in patch || 'gameTemplates' in patch)) {
    page.gameNews = patch.gameNews;
    page.gameTemplates = patch.gameTemplates;
  }
  if (
    current.specialty?.id === 'game'
    || page.specialty?.id === 'game'
    || (current.superAgent && current.superAgentMode === 'game')
    || (page.superAgent && page.superAgentMode === 'game')
  ) {
    if (page.gameId !== current.gameId || page.specialty?.id !== 'game') url.searchParams.delete('templatePublicationId');
    url.searchParams.delete('game');
    url.searchParams.delete('id');
    const view = url.searchParams.get('view');
    if (view === 'templates' || view === 'news') url.searchParams.delete('view');
  }
  const inSettings = Boolean(page.settings) && page.settings !== 'brand-kit' && (page.settings !== 'mcp' || page.mcpInSettings);
  if (!inSettings) {
    url.searchParams.delete('entry_from');
  } else if ('entryFrom' in patch) {
    if (patch.entryFrom) url.searchParams.set('entry_from', patch.entryFrom);
    else url.searchParams.delete('entry_from');
  }
  if (page.workspaceRail && (page.templates || page.explore || page.modelHub || page.skills || page.settings === 'mcp' || page.cinemaLanding || page.studio)) {
    url.searchParams.set('entry', 'workspace');
  }
  if (page.notFound) {
    url.pathname = '/404';
  } else if (page.assetAccess) {
    url.pathname = '/asset-access';
    url.searchParams.set('reason', page.assetAccessReason === 'signin' ? 'signin' : 'unavailable');
    if (page.assetAccessReason === 'signin' && page.assetAccessReturnTo) {
      url.searchParams.set('returnTo', page.assetAccessReturnTo);
    }
  } else if (page.explore) {
    url.pathname = '/explore';
  } else if (page.htmlCommunity) {
    const locale = parseLocalizedHtmlCommunityPath(originalPathname)?.locale ?? 'en';
    const path = localizedHtmlCommunityPath(locale, page.htmlCommunityItem);
    url.pathname = originalPathname.startsWith('/zh/') ? path.replace(/^\/zh-CN\//, '/zh/') : path;
    if (page.htmlCommunityTopic) url.searchParams.set('topic', page.htmlCommunityTopic);
  } else if (page.profile) {
    url.pathname = page.profileTab ? `/profile/${encodeURIComponent(page.profileTab)}` : '/profile';
  } else if (page.motion) {
    url.pathname = '/motion';
  } else if (page.superAgent) {
    if (!page.superAgentChat && page.superAgentMode === 'motion') {
      url.pathname = '/studios/motion';
    } else {
      url.pathname = page.superAgentChat ? `/agent/${encodeURIComponent(page.superAgentChat)}` : '/agent';
      if (page.superAgentMode) url.searchParams.set('mode', page.superAgentMode);
      if (page.superAgentMode === 'design' && page.superAgentDesignModule) {
        url.searchParams.set('scene', page.superAgentDesignModule);
      }
      if (page.superAgentMode === 'game') {
        if (page.gameId) url.searchParams.set('game', page.gameId);
        else if (page.gameNews) url.searchParams.set('view', 'news');
        else if (page.gameTemplates) url.searchParams.set('view', 'templates');
      }
    }
  } else if (page.shortDrama) {
    url.pathname = '/short-drama';
  } else if (page.cinemaLanding) {
    url.pathname = '/cinema';
  } else if (page.designScene) {
    if (page.designProject) {
      url.pathname = `/design/projects/${encodeURIComponent(page.designProject)}`;
      if (page.designScene !== 'projects') url.searchParams.set('scene', page.designScene);
    } else if (page.designScene === 'projects') {
      url.pathname = '/design/projects';
    } else {
      url.pathname = '/studios/design';
      if (page.designScene !== defaultDesignScene) {
        url.searchParams.set('scene', page.designScene);
      }
    }
  } else if (page.modelOverview) {
    url.pathname = `/models/${encodeURIComponent(page.modelOverview)}`;
  } else if (page.modelHub) {
    url.pathname = isLocalizedModelHubSlug(page.modelHub)
      ? localizedModelHubPath(parseLocalizedModelHubPath(originalPathname)?.locale ?? readLocale(), page.modelHub)
      : `/model-hub/${encodeURIComponent(page.modelHub)}`;
  } else if (page.specialty) {
    if (page.specialty.id === 'tv') {
      const { pathname, search } = tvRoute(page.tvPath);
      url.pathname = '/studios/tv' + (pathname === '/' ? '' : pathname);
      new URLSearchParams(search).forEach((value, key) => url.searchParams.set(key, value));
      url.searchParams.delete('tvPath');
    } else {
      url.pathname = `/studios/${encodeURIComponent(page.specialty.id)}`;
    }
    if (page.specialty.techniques.some(id => id === page.skill)) url.searchParams.set('skill', page.skill!);
    if (page.specialty.id === 'game') {
      if (page.gameId) url.searchParams.set('game', page.gameId);
      else if (page.gameNews) url.searchParams.set('view', 'news');
      else if (page.gameTemplates) url.searchParams.set('view', 'templates');
    }
  } else if (page.scenario) {
    const matched = findScenarioRouting(page.scenario);
    if (matched) {
      url.pathname = `/scenarios/${encodeURIComponent(matched.id)}`;
      if (matched.id === 'design-full-chain' && page.scenarioEntry === 'design') url.searchParams.set('entry', 'design');
      if (page.scenarioRun && scenarioRunUuidPattern.test(page.scenarioRun)) url.searchParams.set('run', page.scenarioRun);
      if (page.scenarioStep && findScenarioStepId(matched, page.scenarioStep)) url.searchParams.set('step', page.scenarioStep);
      // The visual studio is the default view; Step by step and Agent mode are named in the URL.
      if (page.scenarioMode === 'agent' || page.scenarioMode === 'manual') url.searchParams.set('mode', page.scenarioMode);
    } else {
      url.pathname = '/scenarios';
    }
  } else if (page.scenarioHub) {
    url.pathname = '/scenarios';
    if (page.scenarioCategory) url.searchParams.set('category', page.scenarioCategory);
  } else if (page.workflowApps) {
    url.pathname = page.workflowAppSlug ? `/apps/${encodeURIComponent(page.workflowAppSlug)}` : '/apps';
  } else if (page.studio) {
    const soundSegment = page.studio.studio.id === 'sound' && !page.studio.landing && !page.studio.home && page.soundTab
      ? page.soundTab
      : page.studio.scene.id;
    if (page.studio.landing) {
      url.pathname = `/create/${encodeURIComponent(page.studio.scene.id)}`;
    } else if (page.studio.mediaTab) {
      url.pathname = `/${encodeURIComponent(page.studio.scene.modality)}/${encodeURIComponent(soundSegment)}`;
    } else if (page.studio.studio.id === 'sound') {
      url.pathname = page.studio.home ? '/audio' : `/audio/${encodeURIComponent(soundSegment)}`;
      if (page.studio.home) url.searchParams.set('home', '1');
    } else if (page.studio.studio.id === 'cinema') {
      url.pathname = `/cinema/${encodeURIComponent(page.studio.scene.id)}`;
    } else if (page.studio.studio.surface === 'techniques') {
      url.pathname = `/studios/${encodeURIComponent(page.studio.studio.id)}/${encodeURIComponent(page.studio.scene.id)}`;
    } else {
      url.pathname = `/${encodeURIComponent(page.studio.studio.id)}/${encodeURIComponent(page.studio.scene.id)}`;
    }
    if (page.studio.studio.surface === 'techniques' ? page.studio.studio.techniques.some(id => id === page.skill) : page.studio.landing && isStudioTechnique(page.skill)) url.searchParams.set('skill', page.skill!);
    if (page.studio.model) url.searchParams.set('model', page.studio.model);
    if (supportsStudioCommunity(page.studio) && page.studioTab) {
      url.searchParams.set('tab', page.studioTab);
      if (page.studioTab === 'community' && page.communityHub) url.searchParams.set('hub', page.communityHub);
    }
    if (cinemaTemplateScene(page.cinemaTemplate) === page.studio.scene.id && (page.studio.landing || page.studio.studio.id === 'cinema')) url.searchParams.set('cinemaTemplate', page.cinemaTemplate!);
  } else if (page.skills) {
    url.pathname = page.skill ? `/skills/${encodeURIComponent(page.skill)}` : '/skills';
    if (page.skillCategory) url.searchParams.set('category', page.skillCategory);
  } else if (page.plugins) {
    url.pathname = page.skill ? `/plugins/${encodeURIComponent(page.skill)}` : '/plugins';
  } else if (page.assets) {
    url.pathname = page.assetId ? `/assets/${encodeURIComponent(page.assetId)}` : '/assets';
    if (page.assetId && page.assetVersion) url.searchParams.set('version', page.assetVersion);
  } else if (page.settings === 'brand-kit') {
    url.pathname = page.brandKit ? `/brand-kit/${encodeURIComponent(page.brandKit)}` : '/brand-kit';
  } else if (page.settings === 'mcp') {
    url.pathname = page.mcpInSettings ? '/settings/mcp' : '/mcp-setup';
    url.searchParams.set('host', page.client);
    if (page.mcpExample) url.searchParams.set('example', page.mcpExample);
    if (page.setup === 'manual') url.searchParams.set('setup', 'manual');
  } else if (page.odi) {
    url.pathname = '/odi';
  } else if (page.settings) {
    url.pathname = `/settings/${encodeURIComponent(page.settings)}`;
    if (page.settings === 'providers' && page.provider) url.searchParams.set('provider', page.provider);
  } else if (page.templates && /^\/templates\/?$/.test(originalPathname)) {
    url.pathname = '/templates';
  } else if (retainedProject) {
    const encodedProject = encodeURIComponent(retainedProject);
    url.pathname = `/editor/${encodedProject}`;
    url.searchParams.delete('project');
    if (!url.hash.startsWith('#project/')) url.hash = `project/${encodedProject}`;
  } else if (!page.templates) {
    url.pathname = '/editor';
  }
  if (pathProject && isValidProjectId(pathProject) && !url.pathname.startsWith('/editor') && !url.searchParams.has('project') && !parseProjectIdFromHash(url.hash)) {
    url.searchParams.set('project', pathProject);
  }
  if (page.explore || page.motion || page.cinemaLanding || page.modelOverview || page.modelHub || page.specialty || page.scenarioHub || page.scenario || page.studio || page.skills) {
    if (page.community) url.searchParams.set('community', page.community);
    if (page.medium) url.searchParams.set('medium', page.medium);
  }
  if (page.templates) {
    if (url.pathname !== '/templates') url.searchParams.set('templates', '1');
    if (page.creators) {
      url.searchParams.set('view', 'creators');
      if (page.creator) url.searchParams.set('creator', page.creator);
    } else if (page.templateCollection) {
      url.searchParams.set('collection', page.templateCollection);
      if (page.templateIndustry && page.templateCollection.startsWith('purpose:')) url.searchParams.set('industry', page.templateIndustry);
      if (page.templateCollection === 'black-friday' && page.skill) url.searchParams.set('skill', page.skill);
    }
  }
  // Closing a collection or switching destinations also dismisses its current detail.
  const template = patch.templates === false ? patch.template : page.template;
  if (template) url.searchParams.set('template', template);
  // The media fragment belongs to one creation session, never to a new destination.
  if (url.hash.startsWith('#media-') && (url.pathname !== '/agent' || page.superAgentMode || patch.superAgent)) {
    url.hash = '';
  }
  return url.pathname + url.search + url.hash;
}
