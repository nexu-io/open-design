import { useEffect, useRef, type RefObject } from 'react';
import { useBlocker, useLocation, type NavigationType } from 'react-router';
import { editorProjectIdFromPath } from '../../../shared/spa-routes';
import { gameShellTarget } from '../utils/gameShell';
import { motionLaneEnabled, motionLaneTarget } from '../utils/motionLane';
import { useI18n } from '../i18n/I18n';
import { requestedProject } from '../motion/workspaceRouting';
import { readWorkspacePage } from '../motion/workspacePageRouting';
import { WORKSPACE_NAVIGATION_REJECTED } from '../utils/workspaceHistory';
import { publicUrl } from '../utils/publicBase';

export type WorkspaceBlockerOptions = {
  enabled: boolean;
  retainedMotionProjectId?: string;
  retainedMotionChatId?: string | null;
  actingRef: RefObject<boolean>;
  waitForSaves: () => Promise<void>;
  onBlockedError: (message: string | null) => void;
  onProjectChangeProceed?: (targetHref?: string) => void;
};

type LocationLike = { pathname: string; search: string; hash: string };

function locationKey(loc: LocationLike): string {
  return `${loc.pathname}${loc.search}${loc.hash}`;
}

function isSameProjectAndSession(current: LocationLike, next: LocationLike): boolean {
  const prevProject = editorProjectIdFromPath(current.pathname) ?? requestedProject(current.search, current.hash);
  const nextProject = editorProjectIdFromPath(next.pathname) ?? requestedProject(next.search, next.hash);
  const prevSession = new URLSearchParams(current.search).get('session');
  const nextSession = new URLSearchParams(next.search).get('session');
  return prevProject === nextProject && prevSession === nextSession;
}

/**
 * React Router `useBlocker`-powered navigation guard for browser history
 * traversal (Back/Forward). Preserves the Forward/Back stack cleanly via
 * `blocker.proceed()` / `blocker.reset()` instead of rolling back with
 * manual `history.go(...)` bookkeeping.
 */
export function useWorkspaceBlocker({
  enabled,
  retainedMotionProjectId,
  retainedMotionChatId,
  actingRef,
  waitForSaves,
  onBlockedError,
  onProjectChangeProceed,
}: WorkspaceBlockerOptions): void {
  const { t } = useI18n();
  const routerLocation = useLocation();
  const latestLocation = useRef<LocationLike>(routerLocation);
  latestLocation.current = routerLocation;
  const latestWait = useRef(waitForSaves);
  latestWait.current = waitForSaves;
  const latestOnError = useRef(onBlockedError);
  latestOnError.current = onBlockedError;
  const latestOnProceed = useRef(onProjectChangeProceed);
  latestOnProceed.current = onProjectChangeProceed;
  const latestTranslate = useRef(t);
  latestTranslate.current = t;
  const pendingProceedKey = useRef<string | null>(null);
  const attemptRef = useRef(0);
  const lastLocationKey = useRef(routerLocation.key);
  const blockerSourceKey = useRef<string | null>(null);

  function externalTarget(next: LocationLike) {
    return motionLaneEnabled()
      ? motionLaneTarget(new URL(locationKey(next), location.origin), new URL(locationKey(latestLocation.current), location.origin))
      : null;
  }

  const coveredEditor = useRef<LocationLike | null>(null);
  const coveredAgent = useRef<{ key: string; projectId: string; chatId: string | null } | null>(null);
  const traversal = useRef(false);
  const gameAction = useRef<NavigationType | null>(null);
  const blocker = useBlocker(({ currentLocation, nextLocation, historyAction }) => {
    traversal.current = historyAction === 'POP';
    blockerSourceKey.current = currentLocation.key;
    if (gameShellTarget(nextLocation)) {
      gameAction.current = historyAction;
      return true;
    }
    if (externalTarget(nextLocation)) return true;
    // Settings hides the same Motion iframe. Leaving that overlay for another
    // workspace page removes it, including on push/replace with no project in either URL.
    if (enabled && retainedMotionProjectId && !actingRef.current) {
      const nextPage = readWorkspacePage(nextLocation.search, nextLocation.hash, nextLocation.pathname);
      const currentPage = readWorkspacePage(currentLocation.search, currentLocation.hash, currentLocation.pathname);
      // A project link can supply an editor absent from the plain conversation.
      // Returning to that chat is safe only if it already hosted the editor.
      const fromChat = currentPage.settings ? coveredAgent.current?.chatId : currentPage.superAgentChat;
      if (retainedMotionChatId && fromChat === retainedMotionChatId
          && nextPage.superAgent && nextPage.superAgentChat === retainedMotionChatId) return false;
      if (nextPage.settings) {
        if (!currentPage.settings) {
          coveredEditor.current = editorProjectIdFromPath(currentLocation.pathname) === retainedMotionProjectId
            ? currentLocation : null;
          coveredAgent.current = currentPage.superAgent
            ? { key: currentLocation.key, projectId: retainedMotionProjectId, chatId: currentPage.superAgentChat } : null;
        }
        return false;
      }
      // Only returning to the exact covered history entry keeps the editor mounted.
      // A new task can target the identical /agent URL but must still flush edits.
      if (currentPage.settings && historyAction === 'POP' && coveredAgent.current?.key === nextLocation.key
          && coveredAgent.current.projectId === retainedMotionProjectId) return false;
      // Entering /editor from Agent repeats the conversation lookup, even for
      // the same film. Only a location change within the retained editor is safe.
      const editor = currentPage.settings ? coveredEditor.current : currentLocation;
      if (editor && editor.pathname === nextLocation.pathname && editor.search === nextLocation.search
          && editorProjectIdFromPath(nextLocation.pathname) === retainedMotionProjectId) return false;
      // Back from Agent may still carry this film in the query or hash.
      // Guard every remaining transition, regardless of project ID or action.
      return true;
    }
    if (!enabled || historyAction !== 'POP') return false;
    const sameProject = isSameProjectAndSession(currentLocation, nextLocation);
    const leavingTemplates =
      readWorkspacePage(currentLocation.search, currentLocation.hash, currentLocation.pathname).templates &&
      !readWorkspacePage(nextLocation.search, nextLocation.hash, nextLocation.pathname).templates;
    return actingRef.current || !sameProject || leavingTemplates;
  });

  // Invalidate any older pending save-flush guard if another navigation commits first.
  useEffect(() => {
    const currentKey = routerLocation.key;
    if (currentKey === lastLocationKey.current) return;
    lastLocationKey.current = currentKey;
    attemptRef.current += 1;
    // A push and an immediate Back can reach React in the same render.
    // Keep a guard that started from the newly committed entry.
    if (blocker.state === 'blocked' && blockerSourceKey.current !== currentKey) {
      pendingProceedKey.current = null;
      blocker.reset();
    }
  }, [routerLocation, blocker]);

  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    let cancelled = false;
    const attempt = ++attemptRef.current;
    const sameProject = isSameProjectAndSession(latestLocation.current, blocker.location);
    const targetKey = locationKey(blocker.location);

    void (async () => {
      try {
        if (actingRef.current) throw new Error(latestTranslate.current('Switching projects. Please try again shortly.'));
        await latestWait.current();
        if (cancelled || attempt !== attemptRef.current) return;
        latestOnError.current(null);
        const game = gameShellTarget(blocker.location);
        if (game) {
          // Replay a traversal at its original index. The route boundary
          // replaces that entry with the shell document after the POP.
          if (gameAction.current === 'POP') {
            blocker.proceed();
          } else {
            blocker.reset();
            if (gameAction.current === 'REPLACE') location.replace(publicUrl(game));
            else location.assign(publicUrl(game));
          }
          return;
        }
        const target = externalTarget(blocker.location);
        if (target) {
          blocker.reset();
          location.assign(publicUrl(target));
          return;
        }
        if (!sameProject && traversal.current) pendingProceedKey.current = targetKey;
        blocker.proceed();
      } catch (err) {
        if (cancelled || attempt !== attemptRef.current) return;
        pendingProceedKey.current = null;
        blocker.reset();
        window.dispatchEvent(new Event(WORKSPACE_NAVIGATION_REJECTED));
        latestOnError.current(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [blocker, actingRef]);

  useEffect(() => {
    const targetKey = pendingProceedKey.current;
    if (!targetKey || blocker.state !== 'unblocked') return;
    if (locationKey(routerLocation) !== targetKey) return;
    pendingProceedKey.current = null;
    latestOnProceed.current?.(targetKey);
  }, [blocker.state, routerLocation]);
}
