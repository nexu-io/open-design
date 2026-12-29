import { useEffect, useSyncExternalStore } from 'react';
import type { ScenarioId } from '../../../shared/scenarios';
import type { SoundTabId } from './soundTabs';
import type { StudioDestination } from './studioDestinations';

export type ActiveStudioContext = 'game' | 'tv' | 'motion' | 'design' | 'ads' | null;

let rememberedStudioContext: ActiveStudioContext = null;
const studioContextListeners = new Set<() => void>();

function setRememberedStudioContext(next: ActiveStudioContext) {
  if (rememberedStudioContext === next) return;
  rememberedStudioContext = next;
  for (const listener of studioContextListeners) listener();
}

function subscribeRememberedStudioContext(listener: () => void) {
  studioContextListeners.add(listener);
  return () => { studioContextListeners.delete(listener); };
}

function getRememberedStudioContext() {
  return rememberedStudioContext;
}

/**
 * Resolves which primary vertical studio owns the current view or active task,
 * so both the persistent top bar highlight and the left rail's "Create" action
 * stay anchored to the user's current studio context.
 */
export function resolveActiveStudioContext({
  specialty,
  motionActive,
  designActive,
  scenarioActive,
  activeChatIntent,
}: {
  specialty?: { id: string } | null;
  motionActive?: boolean;
  designActive?: boolean;
  scenarioActive?: ScenarioId | 'hub' | null;
  activeChatIntent?: string | null;
}): ActiveStudioContext {
  if (specialty?.id === 'tv') return 'tv';
  if (specialty?.id === 'game') return 'game';
  if (specialty?.id === 'ads') return 'ads';
  if (motionActive) return 'motion';
  if (designActive) return 'design';
  if (scenarioActive) return 'ads';
  if (activeChatIntent === 'game') return 'game';
  if (
    activeChatIntent === 'design'
    || activeChatIntent === 'website'
    || activeChatIntent === 'slides'
    || activeChatIntent === 'document'
    || activeChatIntent === 'poster'
  ) return 'design';
  if (activeChatIntent === 'video') return 'motion';
  return null;
}

/**
 * Keeps the user's active vertical studio context sticky across workspace utility views
 * like Library (`库`) and Settings, and clears it when explicitly navigating to Explore,
 * MCP, media tools, or general Agent.
 */
export function useEffectiveStudioContext({
  currentPage,
  activeChatId,
  specialty,
  motionActive,
  designActive,
  cinemaActive,
  shortDramaActive,
  scenarioActive,
  destination,
  soundTab,
  activeChatIntent,
}: {
  currentPage: 'explore' | 'html-community' | 'profile' | 'mcp' | 'plugins' | 'agent' | null;
  activeChatId?: string | null;
  specialty?: { id: string } | null;
  motionActive?: boolean;
  designActive?: boolean;
  cinemaActive?: boolean;
  shortDramaActive?: boolean;
  scenarioActive?: ScenarioId | 'hub' | null;
  destination?: StudioDestination | null;
  soundTab?: SoundTabId | null;
  activeChatIntent?: string | null;
}): ActiveStudioContext {
  const remembered = useSyncExternalStore(
    subscribeRememberedStudioContext,
    getRememberedStudioContext,
    () => null,
  );
  const direct = resolveActiveStudioContext({
    specialty,
    motionActive,
    designActive,
    scenarioActive,
    activeChatIntent,
  });
  const onExplicitNonStudio =
    currentPage === 'explore'
    || currentPage === 'html-community'
    || currentPage === 'profile'
    || currentPage === 'mcp'
    || currentPage === 'plugins'
    || Boolean(cinemaActive)
    || Boolean(shortDramaActive)
    || Boolean(specialty && specialty.id !== 'game' && specialty.id !== 'tv' && specialty.id !== 'ads')
    || Boolean(soundTab)
    || Boolean(destination)
    || (currentPage === 'agent' && !activeChatId && !designActive)
    || (currentPage === 'agent' && Boolean(activeChatId) && Boolean(activeChatIntent) && !direct);

  useEffect(() => {
    if (direct) setRememberedStudioContext(direct);
    else if (onExplicitNonStudio) setRememberedStudioContext(null);
  }, [direct, onExplicitNonStudio]);

  if (direct) return direct;
  if (onExplicitNonStudio) return null;
  return remembered;
}
