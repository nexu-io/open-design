import { findTechniqueStudio, type CreativeStudio, type StudioScene } from '../../../shared/studio-catalog';
import { parseTvStudioWorkspaceSubPath } from '../../../shared/tv-studio-host';
import { resolveStudioEntryPatch, type StudioRouteFlags } from './studioEntryRouting';
import type { DesignSceneTarget, ExploreFilters, WorkspacePage, WorkspacePagePatch } from './workspacePageRouting';

export function resolveScenarioHubPatch(openAdsEnabled: boolean, exploreFilters: ExploreFilters): WorkspacePagePatch {
  const adsStudio = openAdsEnabled ? findTechniqueStudio('ads') : undefined;
  return adsStudio
    ? { specialty: adsStudio, skill: null, settings: null, assets: false, skills: false, templates: false, ...exploreFilters }
    : { scenarioHub: true, scenarioCategory: null, templates: false, ...exploreFilters };
}

export function resolveChooseStudioCanonicalPatch(
  entry: CreativeStudio,
  kind: StudioScene['modality'] | undefined,
  flags: StudioRouteFlags,
  exploreFilters: ExploreFilters,
): { handled: boolean; patch: WorkspacePagePatch | null } {
  if (entry.id === 'game' || entry.id === 'tv' || entry.id === 'ads') {
    return { handled: true, patch: resolveStudioEntryPatch(entry.id, flags, { exploreFilters }) };
  }
  if (entry.surface === 'editor') {
    return { handled: true, patch: resolveStudioEntryPatch('motion', flags) };
  }
  if (entry.id === 'design' && !kind) {
    return { handled: true, patch: resolveStudioEntryPatch('design', flags, { exploreFilters }) };
  }
  return { handled: false, patch: null };
}

export type SuperAgentReturnStudio = 'game' | 'motion' | 'design' | 'tv' | 'agent' | null;

export interface SuperAgentReturnSource {
  sourceSuperAgent: boolean;
  sourceGameStudio: boolean;
  sourceDesignStudioCloud: boolean;
  sourceTvCanvasCompanion: boolean;
  fromSuperAgent: boolean;
  fromSuperAgentStudio: SuperAgentReturnStudio;
}

export function deriveSuperAgentReturnSource(
  sourcePage: WorkspacePage | null | undefined,
  flags: Pick<StudioRouteFlags, 'gameStudioEnabled' | 'designStudioEnabled' | 'opendesignCloudEnabled' | 'opentvCloudEnabled'>,
): SuperAgentReturnSource {
  const notOverlay = Boolean(sourcePage && !sourcePage.templates && !sourcePage.template);
  const sourceSuperAgent = Boolean(notOverlay && sourcePage?.superAgent);
  const sourceGameStudio = Boolean(notOverlay && flags.gameStudioEnabled && sourcePage?.specialty?.id === 'game' && !sourcePage.skills);
  const sourceDesignStudioCloud = Boolean(
    notOverlay && flags.designStudioEnabled && flags.opendesignCloudEnabled && sourcePage?.designScene,
  );
  const sourceTvCanvasCompanion = Boolean(
    notOverlay
    && flags.opentvCloudEnabled
    && sourcePage?.specialty?.id === 'tv'
    && !sourcePage.skills
    && parseTvStudioWorkspaceSubPath(sourcePage.tvPath)?.projectId,
  );
  const fromSuperAgent = sourceSuperAgent || sourceGameStudio || sourceDesignStudioCloud || sourceTvCanvasCompanion;
  const fromSuperAgentStudio: SuperAgentReturnStudio = sourceGameStudio
    || (sourceSuperAgent && !sourcePage?.superAgentChat && sourcePage?.superAgentMode === 'game')
    ? 'game'
    : sourceSuperAgent && !sourcePage?.superAgentChat && sourcePage?.superAgentMode === 'motion'
      ? 'motion'
      : sourceDesignStudioCloud || (sourceSuperAgent && !sourcePage?.superAgentChat && sourcePage?.superAgentMode === 'design')
        ? 'design'
        : sourceTvCanvasCompanion
          ? 'tv'
          : sourceSuperAgent
            ? 'agent'
            : null;
  return {
    sourceSuperAgent,
    sourceGameStudio,
    sourceDesignStudioCloud,
    sourceTvCanvasCompanion,
    fromSuperAgent,
    fromSuperAgentStudio,
  };
}

export function resolveSuperAgentReturnPatch(
  sourcePage: WorkspacePage | null | undefined,
  derived: SuperAgentReturnSource,
  lastAgentChat: string | null,
): WorkspacePagePatch {
  if (derived.sourceGameStudio && sourcePage?.specialty) {
    return {
      specialty: sourcePage.specialty,
      gameId: sourcePage.gameId ?? null,
      gameTemplates: sourcePage.gameTemplates,
      gameNews: sourcePage.gameNews,
      skill: null,
      templates: false,
    };
  }
  if (derived.sourceDesignStudioCloud && sourcePage?.designScene) {
    return {
      designScene: sourcePage.designScene,
      designProject: sourcePage.designProject ?? null,
      templates: false,
    };
  }
  if (derived.sourceTvCanvasCompanion && sourcePage?.specialty) {
    return {
      specialty: sourcePage.specialty,
      tvPath: sourcePage.tvPath ?? null,
      skill: null,
      templates: false,
    };
  }
  const chat = sourcePage?.superAgent && !sourcePage.superAgentChat && sourcePage.superAgentMode
    ? null
    : (sourcePage?.superAgentChat ?? lastAgentChat);
  return {
    superAgent: true,
    superAgentChat: chat,
    superAgentMode: chat ? null : (sourcePage?.superAgentMode ?? null),
    templates: false,
  };
}

export function resolveOpenDesignScenePatch(
  designScene: DesignSceneTarget,
  flags: StudioRouteFlags,
  exploreFilters: ExploreFilters,
): WorkspacePagePatch | null {
  if (!flags.designStudioEnabled) {
    return resolveStudioEntryPatch('design', flags, { exploreFilters });
  }
  return {
    designScene,
    designProject: null,
    ...(designScene !== 'projects' ? { selectedAgentMode: 'design' as const } : {}),
    templates: false,
    ...exploreFilters,
  };
}
