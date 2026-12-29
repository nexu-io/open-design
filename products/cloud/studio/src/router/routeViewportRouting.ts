import { useCallback, useRef } from 'react';
import type { SuperAgentDesignModuleId } from '../../../shared/super-agent';
import type { Translate } from '../i18n/I18n';
import { resolveAgentModeRoutePatch, resolveStudioEntryPatch, type StudioRouteFlags } from '../motion/studioEntryRouting';
import type { SuperAgentReturnStudio } from '../motion/workspaceFrameRouting';
import type { ExploreFilters, SuperAgentRouteMode, WorkspacePage, WorkspacePagePatch } from '../motion/workspacePageRouting';

export function resolveGameStudioLaunchPatch(
  studioRouteFlags: StudioRouteFlags,
  lastExplore: ExploreFilters,
  preserveDocumentState: boolean,
): WorkspacePagePatch {
  return resolveStudioEntryPatch('game', studioRouteFlags, {
    explicit: true,
    preserveDocumentState,
    exploreFilters: lastExplore,
  }) ?? { superAgent: true, superAgentChat: null, superAgentMode: 'game', selectedAgentMode: 'game', templates: false };
}

export function resolveViewportBackStudioName(
  studio: SuperAgentReturnStudio | undefined,
  t: Translate,
): string | null {
  if (studio === 'design') return t('Design Studio');
  if (studio === 'motion') return t('Motion Studio');
  if (studio === 'game') return t('Game Studio');
  if (studio === 'tv') return t('Short Drama Studio');
  return null;
}

export function resolveViewportModeChange(params: {
  mode: SuperAgentRouteMode | null;
  designModule?: SuperAgentDesignModuleId | null;
  page: WorkspacePage;
  studioRouteFlags: StudioRouteFlags;
  isSpecialtyLanding: boolean;
  lastExplore: ExploreFilters;
}): { patch: WorkspacePagePatch; replace: boolean } {
  const { mode, designModule, page, studioRouteFlags, isSpecialtyLanding, lastExplore } = params;
  const nextDesignModule = mode === 'design'
    ? (designModule !== undefined ? designModule : (page.superAgentDesignModule ?? null))
    : null;
  return {
    patch: resolveAgentModeRoutePatch(mode, studioRouteFlags, {
      designModule: nextDesignModule,
      chatId: isSpecialtyLanding ? null : page.superAgentChat,
      explicit: true,
      exploreFilters: lastExplore,
    }),
    replace: !isSpecialtyLanding && mode === null,
  };
}

export function resolveViewportChatIdChangePatch(params: {
  chat: string | null;
  mode?: SuperAgentRouteMode | null;
  page: WorkspacePage;
  studioRouteFlags: StudioRouteFlags;
  isSpecialtyLanding: boolean;
  lastExplore: ExploreFilters;
}): WorkspacePagePatch {
  const { chat, mode, page, studioRouteFlags, isSpecialtyLanding, lastExplore } = params;
  if (chat) {
    return {
      superAgent: true,
      superAgentChat: chat,
      superAgentMode: null,
      superAgentDesignModule: null,
      templates: false,
    };
  }
  const targetMode = mode !== undefined
    ? mode
    : (isSpecialtyLanding ? null : (page.superAgentMode ?? null));
  const targetDesignModule = mode !== undefined
    ? null
    : (targetMode === 'design' ? (page.superAgentDesignModule ?? null) : null);
  return resolveAgentModeRoutePatch(targetMode, studioRouteFlags, {
    designModule: targetDesignModule,
    explicit: false,
    preserveDocumentState: true,
    exploreFilters: lastExplore,
  });
}

/**
 * Returns a referentially stable `onChatIdChange` handler for `SuperAgentWorkspace` so
 * urgent parent renders during route transitions do not trigger premature deferred-handoff consumption.
 */
export function useStableSuperAgentChatIdChange(params: {
  navigatePage: (patch: WorkspacePagePatch, replace?: boolean, mode?: 'from-page' | 'keep') => void;
  page: WorkspacePage;
  studioRouteFlags: StudioRouteFlags;
  isSpecialtyLanding: boolean;
  lastExplore: ExploreFilters;
}): (chat: string | null, replace?: boolean, mode?: SuperAgentRouteMode | null) => void {
  const latestRef = useRef(params);
  latestRef.current = params;
  const { navigatePage } = params;
  return useCallback(
    (chat: string | null, replace?: boolean, mode?: SuperAgentRouteMode | null) => {
      const current = latestRef.current;
      navigatePage(
        resolveViewportChatIdChangePatch({
          chat,
          mode,
          page: current.page,
          studioRouteFlags: current.studioRouteFlags,
          isSpecialtyLanding: current.isSpecialtyLanding,
          lastExplore: current.lastExplore,
        }),
        replace,
      );
    },
    [navigatePage],
  );
}
