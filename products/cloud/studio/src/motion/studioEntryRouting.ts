import { normalizeDesignScenario } from '../../../shared/design-project';
import { findMediaStudio, findTechniqueStudio } from '../../../shared/studio-catalog';
import { studioDestination } from './studioDestinations';
import type { SuperAgentDesignModuleId } from '../../../shared/super-agent';
import { parseTvStudioWorkspaceSubPath } from '../../../shared/tv-studio-host';
import type {
  DesignSceneTarget,
  ExploreFilters,
  SuperAgentRouteMode,
  WorkspacePage,
  WorkspacePagePatch,
} from './workspacePageRouting';

const DEFAULT_DESIGN_SCENE = 'prototype' as const;

export const motionStudioEntry = {
  superAgent: true,
  superAgentChat: null,
  superAgentMode: 'motion',
  selectedAgentMode: 'motion',
  settings: null,
  templates: false,
} as const satisfies WorkspacePagePatch;

export type StudioRouteFlags = {
  readonly cloudDiskless: boolean;
  readonly designStudioEnabled: boolean;
  readonly opendesignCloudEnabled: boolean;
  readonly gameStudioEnabled: boolean;
  readonly opentvCloudEnabled: boolean;
  readonly openAdsEnabled: boolean;
  /** True when the standalone Game Shell (`data-game-shell="1"`) performs a full-page reload on `/studios/game`. */
  readonly gameShellEnabled?: boolean;
};

type CanonicalStudioTarget = 'game' | 'motion' | 'design' | 'tv' | 'ads';

function isDesignCloudActive(
  flags: Pick<StudioRouteFlags, 'cloudDiskless' | 'designStudioEnabled' | 'opendesignCloudEnabled'>,
): boolean {
  return Boolean(flags.cloudDiskless && flags.designStudioEnabled && flags.opendesignCloudEnabled);
}

/**
 * Resolve the canonical route patch for entering a primary Studio surface.
 * Returns `null` when a technique studio (`game`, `tv`, `ads`) is disabled by feature flags.
 */
export function resolveStudioEntryPatch(
  studio: CanonicalStudioTarget,
  flags: StudioRouteFlags,
  options?: {
    designScene?: DesignSceneTarget | null;
    designModule?: SuperAgentDesignModuleId | null;
    explicit?: boolean;
    preserveDocumentState?: boolean;
    exploreFilters?: ExploreFilters;
  },
): WorkspacePagePatch | null {
  const explicit = options?.explicit ?? true;
  const exploreFilters = options?.exploreFilters;

  if (studio === 'motion') {
    return explicit
      ? motionStudioEntry
      : { superAgent: true, superAgentChat: null, superAgentMode: 'motion', settings: null, templates: false };
  }

  if (studio === 'game') {
    if (!flags.gameStudioEnabled) return null;
    if (options?.preserveDocumentState && flags.gameShellEnabled) {
      return {
        superAgent: true,
        superAgentChat: null,
        superAgentMode: 'game',
        ...(explicit ? { selectedAgentMode: 'game' as const } : {}),
        settings: null,
        assets: false,
        skills: false,
        templates: false,
      };
    }
    const gameStudio = findTechniqueStudio('game');
    if (!gameStudio) return null;
    return {
      specialty: gameStudio,
      skill: null,
      gameId: null,
      gameTemplates: false,
      gameNews: false,
      ...(explicit ? { selectedAgentMode: 'game' as const } : {}),
      settings: null,
      assets: false,
      skills: false,
      templates: false,
      ...exploreFilters,
    };
  }

  if (studio === 'tv') {
    if (!flags.opentvCloudEnabled) return null;
    const tvStudio = findTechniqueStudio('tv');
    if (!tvStudio) return null;
    return {
      specialty: tvStudio,
      tvPath: null,
      skill: null,
      settings: null,
      assets: false,
      skills: false,
      templates: false,
      ...exploreFilters,
    };
  }

  if (studio === 'ads') {
    if (!flags.openAdsEnabled) return null;
    const adsStudio = findTechniqueStudio('ads');
    if (!adsStudio) return null;
    return {
      specialty: adsStudio,
      skill: null,
      settings: null,
      assets: false,
      skills: false,
      templates: false,
      ...exploreFilters,
    };
  }

  if (!flags.designStudioEnabled) {
    const designMedia = findMediaStudio('design');
    if (!designMedia) return null;
    return {
      studio: studioDestination(designMedia, 'text-to-image'),
      skill: null,
      studioTab: null,
      communityHub: null,
      settings: null,
      assets: false,
      skills: false,
      templates: false,
      ...exploreFilters,
    };
  }

  if (isDesignCloudActive(flags)) {
    // `image` is a Super Agent design-image module rather than an HTML Design scenario.
    if (options?.designModule === 'image') {
      return {
        superAgent: true,
        superAgentChat: null,
        superAgentMode: 'design',
        ...(explicit ? { selectedAgentMode: 'design' as const } : {}),
        superAgentDesignModule: 'image',
        settings: null,
        assets: false,
        skills: false,
        templates: false,
      };
    }
    const designScene: DesignSceneTarget = options?.designScene
      ?? (options?.designModule ? options.designModule : DEFAULT_DESIGN_SCENE);
    return {
      designScene,
      designProject: null,
      ...(explicit && designScene !== 'projects' ? { selectedAgentMode: 'design' as const } : {}),
      settings: null,
      assets: false,
      skills: false,
      templates: false,
      ...exploreFilters,
    };
  }

  if (options?.designScene === 'projects') {
    return {
      designScene: 'projects',
      designProject: null,
      settings: null,
      assets: false,
      skills: false,
      templates: false,
      ...exploreFilters,
    };
  }

  const fallbackDesignModule: SuperAgentDesignModuleId | null =
    options?.designModule !== undefined
      ? options.designModule
      : (options?.designScene ?? DEFAULT_DESIGN_SCENE);
  return {
    superAgent: true,
    superAgentChat: null,
    superAgentMode: 'design',
    ...(explicit ? { selectedAgentMode: 'design' as const } : {}),
    superAgentDesignModule: fallbackDesignModule,
    settings: null,
    assets: false,
    skills: false,
    templates: false,
  };
}

/**
 * Map a Super Agent creation mode selection onto the canonical Studio route when one owns it,
 * while preserving `/agent?mode=<mode>` for non-studio modes and active chat contexts.
 */
export function resolveAgentModeRoutePatch(
  mode: SuperAgentRouteMode | null,
  flags: StudioRouteFlags,
  options?: {
    designModule?: SuperAgentDesignModuleId | null;
    chatId?: string | null;
    explicit?: boolean;
    preserveDocumentState?: boolean;
    exploreFilters?: ExploreFilters;
  },
): WorkspacePagePatch {
  const explicit = options?.explicit ?? true;
  if (options?.chatId) {
    return {
      superAgent: true,
      superAgentChat: options.chatId,
      superAgentMode: mode,
      ...(explicit && mode ? { selectedAgentMode: mode } : {}),
      superAgentDesignModule: mode === 'design' ? (options.designModule ?? null) : null,
      settings: null,
      assets: false,
      skills: false,
      templates: false,
    };
  }

  if (mode === null) {
    return {
      superAgent: true,
      superAgentChat: null,
      superAgentMode: null,
      superAgentDesignModule: null,
      settings: null,
      assets: false,
      skills: false,
      templates: false,
    };
  }

  if (mode === 'game') {
    const resolved = resolveStudioEntryPatch('game', flags, {
      explicit,
      preserveDocumentState: options?.preserveDocumentState,
      exploreFilters: options?.exploreFilters,
    });
    if (resolved) return resolved;
  }

  if (mode === 'motion') {
    return resolveStudioEntryPatch('motion', flags, { explicit })!;
  }

  if (mode === 'design') {
    if (!flags.designStudioEnabled) {
      return resolveStudioEntryPatch('design', flags, {
        explicit: false,
        exploreFilters: options?.exploreFilters,
      })!;
    }
    if (isDesignCloudActive(flags) && options?.designModule !== 'image') {
      return resolveStudioEntryPatch('design', flags, {
        designModule: options?.designModule,
        explicit,
        exploreFilters: options?.exploreFilters,
      })!;
    }
    return {
      superAgent: true,
      superAgentChat: null,
      superAgentMode: 'design',
      ...(explicit ? { selectedAgentMode: 'design' as const } : {}),
      superAgentDesignModule: options?.designModule ?? null,
      settings: null,
      assets: false,
      skills: false,
      templates: false,
    };
  }

  if ((mode === 'website' || mode === 'deck' || mode === 'document') && isDesignCloudActive(flags)) {
    const normalized = normalizeDesignScenario(mode) ?? DEFAULT_DESIGN_SCENE;
    return resolveStudioEntryPatch('design', flags, {
      designScene: normalized,
      explicit,
      exploreFilters: options?.exploreFilters,
    })!;
  }

  if (mode === 'tv') {
    const resolved = resolveStudioEntryPatch('tv', flags, {
      explicit,
      exploreFilters: options?.exploreFilters,
    });
    if (resolved) return resolved;
    return {
      superAgent: true,
      superAgentChat: null,
      superAgentMode: null,
      superAgentDesignModule: null,
      settings: null,
      assets: false,
      skills: false,
      templates: false,
    };
  }

  return {
    superAgent: true,
    superAgentChat: null,
    superAgentMode: mode,
    ...(explicit ? { selectedAgentMode: mode } : {}),
    superAgentDesignModule: null,
    settings: null,
    assets: false,
    skills: false,
    templates: false,
  };
}

/**
 * Whether `openInSuperAgent` should stage a handoff without firing its synchronous
 * announce event before `navigatePage` commits, avoiding `composerScopeKey` drops.
 */
export function shouldDeferSuperAgentHandoffAnnounce(params: {
  page: WorkspacePage;
  templatesPage: boolean;
  gameStudioEnabled: boolean;
  designStudioEnabled?: boolean;
  opendesignCloudEnabled?: boolean;
  opentvCloudEnabled?: boolean;
  targetChatId: string | null;
}): boolean {
  const {
    page,
    templatesPage,
    gameStudioEnabled,
    designStudioEnabled = false,
    opendesignCloudEnabled = false,
    opentvCloudEnabled = false,
    targetChatId,
  } = params;
  if (templatesPage || page.settings) return false;
  const gameStudioActive = Boolean(gameStudioEnabled && page.specialty?.id === 'game' && !page.skills);
  const designStudioCloudActive = Boolean(
    designStudioEnabled && opendesignCloudEnabled && page.designScene && !page.skills,
  );
  const tvCanvasCompanionActive = Boolean(
    opentvCloudEnabled
    && page.specialty?.id === 'tv'
    && !page.skills
    && parseTvStudioWorkspaceSubPath(page.tvPath)?.projectId,
  );
  const superAgentActive = Boolean(page.superAgent);
  if (!superAgentActive && !gameStudioActive && !designStudioCloudActive && !tvCanvasCompanionActive) return false;
  const currentChatId = (gameStudioActive || designStudioCloudActive || tvCanvasCompanionActive)
    ? null
    : page.superAgentChat;
  if (currentChatId !== targetChatId) return true;
  if (gameStudioActive || designStudioCloudActive || tvCanvasCompanionActive) return true;
  return !page.superAgentChat
    && (page.superAgentMode === 'game' || page.superAgentMode === 'motion' || page.superAgentMode === 'design');
}
