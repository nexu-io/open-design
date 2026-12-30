import { subscribeAccountChanged } from '../../gameHostBoundary/account';
import { currentGameUrl, replaceGameUrl } from '../../gameHostBoundary/chrome';
import { readStorage, writeStorage } from '../../gameHostBoundary/storage';
import { getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch } from '../swrCache';
import {
  useCallback, useEffect, useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Button } from 'open-design-ui/button';
import { Slider } from 'open-design-ui/slider';
import type { GameCard } from '../../../../shared/game-contract';
import { MenuPanel } from '../../components/ui/MenuPanel';
import { Popover } from '../../components/ui/Popover';
import { StudioToastViewport } from '../../components/StudioToastViewport';
import { Tooltip } from '../../components/ui/Tooltip';
import { useToast } from '../../hooks/useToast';
import { useVisibilityPolling } from '../../hooks/useVisibilityPolling';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { useCloudDisklessMode } from '../../utils/cloudRuntime';
import { markHostedAccountSignedOut } from '../AccountSettings';
import { isDeferredP2Error } from '../p2Deferred';
import {
  clampVolume,
  postGameAudioState,
  readGameAudioPref,
  writeGameAudioPref,
  type GameAudioPref,
} from './gameAudioPref';
import { gameApi, genreLabels, isTopEarningGame, mergeGameInteraction, TOP_EARNING_TAG } from './gameCatalogRuntime';
import {
  computeSeededLikeBaseline,
  formatFeedLikeCount,
  type FeedTransitionDirection,
} from './gameFeedEngine';
import { OPENDESIGN_GITHUB_REPOSITORY, peekRepositoryStars, readRepositoryStars, STARS_REFRESH_MS } from '../githubRepository';
import { useAccountSummary } from '../AccountSettings';
import { startAccountLogin } from '../accountLogin';
import { getMotionSignedIn } from '../trackingContext';
import { newTrackingId, send as sendMotionReport } from '../reporting';
import { trackV2ElementClicked, trackV2ElementViewed } from '../trackingV2';
import { sanitizeV2EntityId } from '../../../../tracking/v2/contract.ts';
import { GameFeedFramePool } from './GameFeedFramePool';
import { useGameStageOverride } from './gameStageOverride';
import { GameFeedNudgeCarousel, type FeedNudgeItem } from './GameFeedNudgeCarousel';
import { GameEarningsNews } from './GameEarningsNews';
import {
  canPromptGameInteractionSignIn,
  isConfirmedCloudGuest,
  requestInteractionSignIn,
} from './gameAuthPrompt';
import {
  apiValueToReaction,
  getGameReactionUserScope,
  reactionToApiValue,
  readStoredGameReaction,
  resolveEffectiveGameReaction,
  writeStoredGameReaction,
  type GameReactionValue,
} from './gameReactions';
import './gameFeedStage.css';
import { RiArrowDownSLine, RiCloseLine, RiExternalLinkLine, RiFullscreenExitLine, RiFullscreenLine, RiGamepadLine, RiInformationLine, RiMoreLine, RiPaletteLine, RiRefreshLine, RiShareForwardLine, RiSparklingFill, RiSparklingLine, RiThumbDownFill, RiThumbDownLine, RiThumbUpFill, RiThumbUpLine, RiVolumeUpLine } from 'open-design-ui/icons';

const WHEEL_SWITCH_COOLDOWN_MS = 550;
const SWIPE_THRESHOLD_PX = 42;
const LIKE_BURST_DURATION_MS = 760;
const NEXT_TIP_SEEN_KEY = 'om.game-feed.next-tip.v1';
const NUDGE_DISMISSED_SESSION_KEY = 'om.game-feed.nudge-dismissed.v1';
const NUDGE_SHOW_DELAY_MS = 2200;
export const FEED_HIGH_INTENT_PLAY_MS = 15_000;

/**
 * Resolve the viewer's reaction before any cloud hydration has landed.
 *
 * Local mode keeps the device-scoped cache and may fall back to the card's own reaction. Cloud mode
 * must never trust a raw catalogue card: it can still carry the viewer state of the retained workspace
 * `.state.json`, which may be another account's. Only when the caller explicitly passes
 * `trustCardViewerState` (for example `GameStudio`, whose cards are neutralized by
 * `applyCloudInteractionPatches` and updated only by authoritative cloud responses) may the feed
 * read `game.reaction`; raw catalogue cards keep the identity-scoped cache guard.
 */
export function resolveViewerReaction(
  game: Pick<GameCard, 'id' | 'reaction'>,
  isCloudMode: boolean,
  trustCardViewerState = false,
): GameReactionValue {
  if (!isCloudMode) return resolveEffectiveGameReaction(game);
  if (trustCardViewerState) return apiValueToReaction(game.reaction);
  return getGameReactionUserScope() ? readStoredGameReaction(game.id) : null;
}

type LikeBurstParticle = {
  dx: string;
  dy: string;
  rot: string;
  delay: string;
  size: number;
  tone: 'danger' | 'warning' | 'accent';
};

const LIKE_BURST_PARTICLES: readonly LikeBurstParticle[] = [
  { dx: '-28px', dy: '-54px', rot: '-18deg', delay: '0ms', size: 15, tone: 'danger' },
  { dx: '-10px', dy: '-66px', rot: '12deg', delay: '45ms', size: 13, tone: 'warning' },
  { dx: '-42px', dy: '-38px', rot: '-26deg', delay: '90ms', size: 12, tone: 'accent' },
  { dx: '-20px', dy: '-44px', rot: '10deg', delay: '130ms', size: 11, tone: 'danger' },
];

function renderLikeBurstLayer(burstId: number) {
  return (
    <span
      key={burstId}
      className="om-gf-like-burst-layer"
      data-game-like-burst={burstId}
      aria-hidden="true"
    >
      <span className="om-gf-like-ring" />
      <span className="om-gf-like-plus">+1</span>
      {LIKE_BURST_PARTICLES.map((p, idx) => (
        <span
          key={idx}
          className="om-gf-like-thumb-particle"
          data-tone={p.tone}
          style={{
            '--om-gf-dx': p.dx,
            '--om-gf-dy': p.dy,
            '--om-gf-rot': p.rot,
            '--om-gf-delay': p.delay,
          } as CSSProperties}
        >
          <RiThumbUpFill size={p.size} />
        </span>
      ))}
    </span>
  );
}

// Consume `?info=news` once for the matching game and drop it from the URL so closing the card or
// remounting the stage never reopens it, and a missing game never transfers it to another title.
function consumeNewsDeepLink(gameId: string): boolean {
  if (typeof location === 'undefined') return false;
  const url = currentGameUrl();
  if (url.searchParams.get('info') !== 'news') return false;
  const requested = url.searchParams.get('game');
  if (requested && requested !== gameId) return false;
  url.searchParams.delete('info');
  try {
    replaceGameUrl(url);
  } catch {
    /* The open card still works when history cannot be rewritten. */
  }
  return true;
}

function readBoolStorage(key: string): boolean {
  try {
    return readStorage('local', key) === '1';
  } catch {
    return false;
  }
}

function writeBoolStorage(key: string): void {
  try {
    writeStorage('local', key, '1');
  } catch {
    /* ignore storage errors */
  }
}

function readSessionBool(key: string): boolean {
  try {
    return readStorage('session', key) === '1';
  } catch {
    return false;
  }
}

function writeSessionBool(key: string): void {
  try {
    writeStorage('session', key, '1');
  } catch {
    /* ignore */
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export interface GameReactionOrder {
  /** Allocate a new monotonic token when either surface starts a reaction mutation for `gameId`. */
  begin: (gameId: string) => number;
  /** Read the latest started reaction token for `gameId` (0 before any write in the current epoch). */
  current: (gameId: string) => number;
  /**
   * Notify the coordinator that an older reaction request committed on the server after a newer
   * token superseded it, so recovery can re-read PostgreSQL if the superseding request already failed.
   */
  onSupersededResult?: (gameId: string, token: number) => void;
  /**
   * Notify the coordinator that the current reaction request failed, so it can recover authoritative
   * server state when an earlier superseded request may have committed on PostgreSQL.
   */
  onFailure?: (gameId: string, failedToken: number) => void;
}

export interface GameFeedStageProps {
  game: GameCard;
  nextGame?: GameCard | null;
  nextGames?: readonly GameCard[];
  previousGame?: GameCard | null;
  canGoPrevious?: boolean;
  libraryCount?: number;
  transitionDirection: FeedTransitionDirection;
  cycledNotice?: boolean;
  iframeRef: RefObject<HTMLIFrameElement | null>;
  bridgeToken?: string;
  onActiveFrameLoad?: () => void;
  canRemix: boolean;
  reloadKey?: number;
  useWarmFramePool?: boolean;
  viewportOverride?: 'desktop' | 'tablet' | 'mobile';
  audioPref?: GameAudioPref;
  onChangeAudioPref?: (next: GameAudioPref) => void;
  onBackgroundLoadingChange?: (loading: boolean) => void;
  onActivePlayOutcome?: (game: GameCard, outcome: 'success' | 'failure', attemptKey: string) => void;
  extraNudges?: readonly FeedNudgeItem[];
  onPrevious: () => void;
  onNext: () => void;
  onSurpriseMe?: () => void;
  onReplay: () => void;
  /** Remix this game; `area` attributes the click (the rail is `game_detail`). */
  onRemix?: (area?: 'game_detail' | 'game_news') => void;
  onShare?: () => void;
  shareControl?: ReactNode;
  onOpenExternal?: () => void;
  onOpenInGameStudio?: () => void;
  isSignedIn?: boolean;
  onSignIn?: () => void;
  /**
   * When true, `game.reaction` has already been neutralized/patched by the parent from authoritative
   * cloud responses (such as `GameStudio`), so the feed stays in sync when a sibling control (like the
   * detail footer) mutates the reaction. Raw catalogue callers must leave this false.
   */
  trustCardViewerState?: boolean;
  /**
   * Optional cross-surface reaction request coordinator shared with a sibling control (such as
   * `GameStudio`'s detail footer), so a slower reaction response from one surface can never overwrite
   * a newer reaction request started on the other surface.
   */
  reactionOrder?: GameReactionOrder;
  /**
   * Only called with authoritative interaction answers — the account-scoped hydration response and the user's
   * own successful reaction write — after the account-epoch and reaction-sequence guards below have passed.
   * Never called for card edits such as a trailer job, which must not speak for the viewer state.
   */
  onGameUpdated?: (game: GameCard, reactionToken?: number) => void;
  loadScene?: 'gallery' | 'random_trial' | 'studio_preview';
  children?: ReactNode;
}

export function GameFeedStage({
  game,
  nextGame,
  nextGames,
  previousGame,
  canGoPrevious = true,
  libraryCount,
  transitionDirection,
  cycledNotice = false,
  iframeRef,
  bridgeToken,
  onActiveFrameLoad,
  canRemix,
  reloadKey,
  useWarmFramePool = false,
  viewportOverride,
  loadScene,
  audioPref: controlledAudioPref,
  onChangeAudioPref,
  onBackgroundLoadingChange,
  onActivePlayOutcome,
  extraNudges,
  onPrevious,
  onNext,
  onSurpriseMe,
  onReplay,
  onRemix,
  onShare,
  shareControl,
  onOpenExternal,
  onOpenInGameStudio,
  isSignedIn: isSignedInProp,
  onSignIn,
  trustCardViewerState = false,
  reactionOrder,
  onGameUpdated,
  children,
}: GameFeedStageProps) {
  const { t, locale } = useI18n();
  const override = useGameStageOverride();
  const stageOverride = override?.stage ?? null;
  const placeRail = (rail: ReactNode) => override?.railTarget ? createPortal(rail, override.railTarget) : rail;
  const reskinControl = override?.reskin;
  const isCloudMode = useCloudDisklessMode();
  const toast = useToast();
  const { account: resolvedAccount } = useAccountSummary({
    eager: isSignedInProp === undefined && getMotionSignedIn() === undefined,
  });
  const isSignedIn = isSignedInProp
    ?? (resolvedAccount ? resolvedAccount.state === 'signed-in' : Boolean(getMotionSignedIn()));
  const stageRootRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const poolIframeRef = useRef<HTMLIFrameElement | null>(null);
  const wheelCooldownUntilRef = useRef(0);
  const pointerSwipeRef = useRef<{ id: number; startX: number; startY: number } | null>(null);

  const [internalAudioPref, setInternalAudioPref] = useState<GameAudioPref>(() => readGameAudioPref());
  const audioPref = controlledAudioPref ?? internalAudioPref;
  const isExternalGame = Boolean(game.external);
  const [moreOpen, setMoreOpen] = useState(false);
  // `?info=news` deep-links straight to the earnings news in game info, for the first game only.
  const [newsDeepLink] = useState(() => consumeNewsDeepLink(game.id));
  const [infoOpen, setInfoOpen] = useState(newsDeepLink);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [fallbackFullscreen, setFallbackFullscreen] = useState(false);
  const fullscreenFallbackTimerRef = useRef<number | null>(null);
  const isFullscreen = nativeFullscreen || fallbackFullscreen;
  const [swipeHint, setSwipeHint] = useState<'next' | 'previous' | null>(null);
  const [likeBurst, setLikeBurst] = useState<{ id: number; surface: 'rail' | 'info' } | null>(null);
  const likeBurstSeqRef = useRef(0);
  const likeBurstTimerRef = useRef<number | null>(null);
  const [showNextTip, setShowNextTip] = useState(() => !readBoolStorage(NEXT_TIP_SEEN_KEY));
  const [nudgeVisible, setNudgeVisible] = useState(false);
  const [nudgeDismissed, setNudgeDismissed] = useState(() =>
    readSessionBool(NUDGE_DISMISSED_SESSION_KEY),
  );
  const [activeNudgeId, setActiveNudgeId] = useState<string | null>(null);
  const [githubStars, setGithubStars] = useState<number | null>(peekRepositoryStars);
  const initialGameIdRef = useRef<string>(game.id);
  const [highIntentReached, setHighIntentReached] = useState(false);
  const [activeBackgroundLoading, setActiveBackgroundLoading] = useState(false);
  const [activeLoaded, setActiveLoaded] = useState(!useWarmFramePool);
  const [localReloadById, setLocalReloadById] = useState<Record<string, number>>({});
  const prevReloadKeyRef = useRef(reloadKey);

  useEffect(() => {
    if (!useWarmFramePool) {
      setActiveBackgroundLoading(false);
      setActiveLoaded(true);
    }
  }, [useWarmFramePool]);

  useEffect(() => {
    onBackgroundLoadingChange?.(useWarmFramePool && activeBackgroundLoading);
  }, [activeBackgroundLoading, onBackgroundLoadingChange, useWarmFramePool]);

  useEffect(() => () => {
    onBackgroundLoadingChange?.(false);
  }, [onBackgroundLoadingChange]);

  useEffect(() => {
    if (reloadKey !== undefined && reloadKey !== prevReloadKeyRef.current) {
      prevReloadKeyRef.current = reloadKey;
      setLocalReloadById(prev => ({ ...prev, [game.id]: (prev[game.id] ?? 0) + 1 }));
    }
  }, [game.id, reloadKey]);

  const syncedPoolIframeRef = useMemo(
    () => ({
      get current() {
        return poolIframeRef.current;
      },
      set current(el: HTMLIFrameElement | null) {
        poolIframeRef.current = el;
        if (iframeRef && 'current' in iframeRef) {
          (iframeRef as { current: HTMLIFrameElement | null }).current = el;
        }
      },
    }),
    [iframeRef],
  );

  const [reaction, setReaction] = useState<GameReactionValue>(() =>
    resolveViewerReaction(game, isCloudMode, trustCardViewerState),
  );
  const currentGameIdRef = useRef<string>(game.id);
  const latestGameRef = useRef<GameCard>(game);
  latestGameRef.current = game;
  const onGameUpdatedRef = useRef(onGameUpdated);
  onGameUpdatedRef.current = onGameUpdated;
  const reactionOrderRef = useRef(reactionOrder);
  reactionOrderRef.current = reactionOrder;
  const [initialGameId] = useState(game.id);

  const clearLikeBurstTimer = useCallback(() => {
    if (likeBurstTimerRef.current !== null) {
      window.clearTimeout(likeBurstTimerRef.current);
      likeBurstTimerRef.current = null;
    }
  }, []);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearLikeBurstTimer();
    };
  }, [clearLikeBurstTimer]);

  const [accountEpoch, setAccountEpoch] = useState(0);
  const accountEpochRef = useRef(0);
  const reactionOpSeqByGameRef = useRef<Map<string, number>>(new Map());
  // Separate sequence for authoritative parent card re-seeds so the feed's own hydration effect can
  // drop stale snapshots without cancelling an in-flight `handleReact` write started before re-seed.
  const cardSyncSeqByGameRef = useRef<Map<string, number>>(new Map());
  // Tracks games whose reaction is already being replayed in-place right after popup sign-in so
  // the post-login `accountEpoch` hydration effect does not fire a redundant read that could race
  // with or overwrite the authoritative POST /reaction result.
  const postAuthReplayEpochByGameRef = useRef<Map<string, number>>(new Map());
  const prevHydrationEpochRef = useRef(accountEpoch);

  useEffect(() => {
    const onAccountChanged = () => {
      accountEpochRef.current += 1;
      reactionOpSeqByGameRef.current.clear();
      cardSyncSeqByGameRef.current.clear();
      postAuthReplayEpochByGameRef.current.clear();
      setAccountEpoch(accountEpochRef.current);
    };
    return subscribeAccountChanged(onAccountChanged);
  }, []);

  // Raw cloud catalogue cards cannot be trusted for viewer state because they may carry another
  // account's retained `.state.json` fields. Callers that neutralize and overlay cards from
  // authoritative cloud responses (`trustCardViewerState`) opt in to keeping the rail in sync with
  // external updates (such as the detail footer Like/Dislike buttons).
  const cardReactionSignal = !isCloudMode || trustCardViewerState ? game.reaction : null;
  const prevCardSyncRef = useRef({
    gameId: game.id,
    accountEpoch,
    reaction: cardReactionSignal,
  });
  useEffect(() => {
    const prev = prevCardSyncRef.current;
    const nextReaction = resolveViewerReaction(game, isCloudMode, trustCardViewerState);
    setReaction(nextReaction);
    if (
      isCloudMode &&
      trustCardViewerState &&
      prev.gameId === game.id &&
      prev.accountEpoch === accountEpoch &&
      prev.reaction !== cardReactionSignal
    ) {
      // An authoritative cloud card reaction update landed for this open game (e.g. from the detail
      // footer or Studio hydration); bump the card-sync counter rather than `reactionOpSeqByGameRef`
      // so an older in-flight feed hydration drops out without cancelling an in-flight `handleReact`.
      cardSyncSeqByGameRef.current.set(
        game.id,
        (cardSyncSeqByGameRef.current.get(game.id) ?? 0) + 1,
      );
      const scope = getGameReactionUserScope();
      if (scope) {
        writeStoredGameReaction(game.id, nextReaction, undefined, scope);
      }
    }
    prevCardSyncRef.current = {
      gameId: game.id,
      accountEpoch,
      reaction: cardReactionSignal,
    };
    if (currentGameIdRef.current !== game.id) {
      postAuthReplayEpochByGameRef.current.delete(currentGameIdRef.current);
      currentGameIdRef.current = game.id;
      if (game.id !== initialGameIdRef.current) {
        setHighIntentReached(true);
      }
      clearLikeBurstTimer();
      setLikeBurst(null);
      setMoreOpen(false);
      setInfoOpen(false);
    }
  }, [accountEpoch, cardReactionSignal, clearLikeBurstTimer, game.id, isCloudMode, trustCardViewerState]);

  // In cloud mode, hydrate authoritative account-scoped interaction state on load and account switches.
  useEffect(() => {
    const isAccountSwitchHydration = prevHydrationEpochRef.current !== accountEpoch;
    prevHydrationEpochRef.current = accountEpoch;
    if (!isCloudMode) return;
    let cancelled = false;
    const targetGameId = game.id;
    const epochAtStart = accountEpochRef.current;
    const storageEpoch = getPrivateStorageEpoch();
    const scopeAtStart = getGameReactionUserScope();
    const seqAtStart = reactionOpSeqByGameRef.current.get(targetGameId) ?? 0;
    const cardSyncSeqAtStart = cardSyncSeqByGameRef.current.get(targetGameId) ?? 0;
    const reactionTokenAtStart = reactionOrderRef.current?.current(targetGameId);
    // Skip redundant post-login hydration when either this feed or a sibling surface (such as
    // GameProject's detail footer) has already begun/committed a reaction write in this new epoch.
    if (
      postAuthReplayEpochByGameRef.current.get(targetGameId) === epochAtStart ||
      (isAccountSwitchHydration &&
        trustCardViewerState &&
        reactionTokenAtStart !== undefined &&
        reactionTokenAtStart > 0)
    ) {
      return;
    }
    void gameApi
      .interactions([targetGameId])
      .then(({ items }) => {
        // Ignore stale hydration if account switched, game switched, user clicked a newer reaction,
        // a sibling surface started a reaction request, or an authoritative parent card re-seed landed.
        if (
          cancelled ||
          !isCurrentPrivateStorageEpoch(storageEpoch) ||
          accountEpochRef.current !== epochAtStart ||
          currentGameIdRef.current !== targetGameId ||
          (reactionOpSeqByGameRef.current.get(targetGameId) ?? 0) !== seqAtStart ||
          (cardSyncSeqByGameRef.current.get(targetGameId) ?? 0) !== cardSyncSeqAtStart ||
          (reactionTokenAtStart !== undefined &&
            reactionOrderRef.current?.current(targetGameId) !== reactionTokenAtStart)
        ) {
          return;
        }
        const summary = items?.[targetGameId];
        if (!summary) return;
        const serverReaction = apiValueToReaction(summary.reaction);
        setReaction(serverReaction);
        // Never write cloud server reactions into unscoped guest storage before identity is bound.
        if (scopeAtStart) {
          writeStoredGameReaction(targetGameId, serverReaction, undefined, scopeAtStart);
        }
        const currentGame = latestGameRef.current;
        if (currentGame.id === targetGameId) {
          const merged = mergeGameInteraction(currentGame, summary);
          if (reactionTokenAtStart !== undefined) {
            onGameUpdatedRef.current?.(merged, reactionTokenAtStart);
          } else {
            onGameUpdatedRef.current?.(merged);
          }
        }
      })
      .catch(() => {
        /* Hydration is best-effort; local scoped fallback stays intact. */
      });
    return () => {
      cancelled = true;
    };
  }, [accountEpoch, game.id, isCloudMode]);

  // Keep the nudge carousel's GitHub stars live: pause polling in background tabs via shared visibility polling.
  useVisibilityPolling(
    async (signal) => {
      const value = await readRepositoryStars();
      if (!signal.aborted && value !== null) setGithubStars(value);
    },
    { intervalMs: STARS_REFRESH_MS },
  );

  const readyForNudge = !useWarmFramePool || activeLoaded;

  // Reveal bottom-right system nudge carousel only after the active game is loaded and settled.
  useEffect(() => {
    if (nudgeDismissed || !readyForNudge) {
      setNudgeVisible(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setNudgeVisible(true);
    }, NUDGE_SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [nudgeDismissed, readyForNudge]);

  // Unlock high-intent conversion nudges after sustained play in the feed.
  useEffect(() => {
    if (highIntentReached || !readyForNudge) return;
    const timer = window.setTimeout(() => {
      setHighIntentReached(true);
    }, FEED_HIGH_INTENT_PLAY_MS);
    return () => window.clearTimeout(timer);
  }, [highIntentReached, readyForNudge]);

  // Sync Web Audio / media volume & mute state with embedded iframe bridge (legacy non-pool slot).
  useEffect(() => {
    if (useWarmFramePool) return;
    postGameAudioState(iframeRef.current, audioPref);
  }, [audioPref, game.id, iframeRef, useWarmFramePool]);

  useEffect(() => {
    if (useWarmFramePool) return;
    const onMessage = (event: MessageEvent) => {
      const frame = iframeRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      let expectedOrigin: string | null = null;
      const rawSrc = frame.getAttribute('src') || frame.src;
      if (rawSrc) {
        try {
          const parsed = new URL(rawSrc, window.location.href);
          if (parsed.origin !== window.location.origin && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
            expectedOrigin = parsed.origin;
          }
        } catch { /* ignore unparseable src */ }
      }
      if (expectedOrigin) {
        if (event.origin !== expectedOrigin) return;
      } else if (event.origin !== 'null' && event.origin !== window.location.origin && event.origin !== '') {
        return;
      }
      const data = event.data as { type?: unknown } | null;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'vela:game-audio-ready') {
        postGameAudioState(frame, audioPref, expectedOrigin);
      }
    };
    window.addEventListener('message', onMessage);
    const syncTimer = window.setTimeout(() => {
      postGameAudioState(iframeRef.current, audioPref);
    }, 350);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(syncTimer);
    };
  }, [audioPref, game.id, iframeRef, useWarmFramePool]);

  const clearFullscreenFallback = useCallback(() => {
    if (fullscreenFallbackTimerRef.current === null) return;
    window.clearTimeout(fullscreenFallbackTimerRef.current);
    fullscreenFallbackTimerRef.current = null;
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      const activeEl = document.fullscreenElement;
      const matched = Boolean(
        activeEl
        && (activeEl === viewportRef.current || activeEl === stageRootRef.current),
      );
      if (matched) {
        clearFullscreenFallback();
        setNativeFullscreen(true);
        setFallbackFullscreen(false);
      } else {
        setNativeFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      clearFullscreenFallback();
    };
  }, [clearFullscreenFallback]);

  const dismissNextTip = useCallback(() => {
    setShowNextTip(false);
    writeBoolStorage(NEXT_TIP_SEEN_KEY);
  }, []);

  const triggerNext = useCallback(() => {
    dismissNextTip();
    setHighIntentReached(true);
    onNext();
  }, [dismissNextTip, onNext]);

  const triggerPrevious = useCallback(() => {
    if (!canGoPrevious) return;
    dismissNextTip();
    setHighIntentReached(true);
    onPrevious();
  }, [canGoPrevious, dismissNextTip, onPrevious]);

  const applyAudio = useCallback((next: GameAudioPref) => {
    const normalized: GameAudioPref = {
      muted: Boolean(next.muted) || next.volume <= 0,
      volume: clampVolume(next.volume),
    };
    if (onChangeAudioPref) {
      onChangeAudioPref(normalized);
    } else {
      setInternalAudioPref(normalized);
      writeGameAudioPref(normalized);
    }
  }, [onChangeAudioPref]);

  const toggleMute = useCallback(() => {
    if (isExternalGame) return;
    const prev = audioPref;
    const next: GameAudioPref = prev.muted
      ? { muted: false, volume: prev.volume > 0 ? prev.volume : 0.7 }
      : { muted: true, volume: prev.volume };
    applyAudio(next);
  }, [applyAudio, audioPref, isExternalGame]);

  // Game-safe shortcuts: Alt+ArrowUp / Alt+ArrowDown / Alt+M + Escape for overlays.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (infoOpen) {
          event.stopPropagation();
          setInfoOpen(false);
          return;
        }
        if (moreOpen) {
          event.stopPropagation();
          setMoreOpen(false);
          return;
        }
        if (fallbackFullscreen) {
          event.stopPropagation();
          setFallbackFullscreen(false);
          return;
        }
      }
      if (isEditableElement(event.target)) return;
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          triggerNext();
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          triggerPrevious();
        } else if (event.key.toLowerCase() === 'm') {
          event.preventDefault();
          toggleMute();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fallbackFullscreen, infoOpen, moreOpen, toggleMute, triggerNext, triggerPrevious]);

  const { showToast } = toast;

  const handleReact = useCallback(
    (target: 'like' | 'dislike', surface: 'rail' | 'info' = 'rail') => {
      const gameSnapshot = latestGameRef.current;
      const targetGameId = gameSnapshot.id;
      const previous = reaction;
      const scopeAtStart = getGameReactionUserScope();
      const epochAtStart = accountEpochRef.current;
      const storageEpoch = getPrivateStorageEpoch();

      const next: GameReactionValue = previous === target ? null : target;
      const desiredApiValue = reactionToApiValue(next);
      const canUseSignInModal = isCloudMode && canPromptGameInteractionSignIn();
      const promptSignInAndReplay = () =>
        requestInteractionSignIn({
          action: 'game_reaction',
          gameId: targetGameId,
          gameSource: gameSnapshot.source,
          reactionValue: desiredApiValue,
          onAuthSuccess: async () => {
            if (!mountedRef.current) return;
            // Runs after `motion:account-changed` has already advanced `accountEpochRef`
            // and bound the new signed-in identity scope. Capture epoch/scope/opSeq/token BEFORE
            // awaiting the write so a concurrent switch, sibling click, or slower hydration cannot collide.
            const resumeEpoch = accountEpochRef.current;
            const resumeStorageEpoch = getPrivateStorageEpoch();
            const resumeScope = getGameReactionUserScope();
            const resumeSeq = (reactionOpSeqByGameRef.current.get(targetGameId) ?? 0) + 1;
            reactionOpSeqByGameRef.current.set(targetGameId, resumeSeq);
            postAuthReplayEpochByGameRef.current.set(targetGameId, resumeEpoch);
            const resumeReactionToken = reactionOrderRef.current?.begin(targetGameId);
            try {
              const updated = await gameApi.react(targetGameId, desiredApiValue, gameSnapshot.source, {
                suppressAuthRecovery: true,
              });
              if (!mountedRef.current || !isCurrentPrivateStorageEpoch(resumeStorageEpoch) || accountEpochRef.current !== resumeEpoch) {
                return;
              }
              const superseded =
                resumeReactionToken !== undefined &&
                reactionOrderRef.current?.current(targetGameId) !== resumeReactionToken;
              if (
                (reactionOpSeqByGameRef.current.get(targetGameId) ?? 0) !== resumeSeq ||
                superseded
              ) {
                if (superseded && resumeReactionToken !== undefined) {
                  reactionOrderRef.current?.onSupersededResult?.(targetGameId, resumeReactionToken);
                }
                return;
              }
              // Bump card-sync sequence so an in-flight post-login GET /interactions snapshot
              // that started before this POST committed cannot overwrite the authoritative result.
              cardSyncSeqByGameRef.current.set(
                targetGameId,
                (cardSyncSeqByGameRef.current.get(targetGameId) ?? 0) + 1,
              );
              const baseGame =
                latestGameRef.current.id === targetGameId ? latestGameRef.current : gameSnapshot;
              const merged = mergeGameInteraction(baseGame, updated);
              const authoritative = apiValueToReaction(merged.reaction);
              if (resumeScope) {
                writeStoredGameReaction(targetGameId, authoritative, undefined, resumeScope);
              }
              if (currentGameIdRef.current === targetGameId) {
                setReaction(authoritative);
                if (authoritative === 'like') {
                  clearLikeBurstTimer();
                  likeBurstSeqRef.current += 1;
                  setLikeBurst({ id: likeBurstSeqRef.current, surface });
                  likeBurstTimerRef.current = window.setTimeout(() => {
                    likeBurstTimerRef.current = null;
                    setLikeBurst(null);
                  }, LIKE_BURST_DURATION_MS);
                }
              }
              if (resumeReactionToken !== undefined) {
                onGameUpdatedRef.current?.(merged, resumeReactionToken);
              } else {
                onGameUpdatedRef.current?.(merged);
              }
            } catch {
              if (postAuthReplayEpochByGameRef.current.get(targetGameId) === resumeEpoch) {
                postAuthReplayEpochByGameRef.current.delete(targetGameId);
              }
              if (
                !mountedRef.current ||
                !isCurrentPrivateStorageEpoch(resumeStorageEpoch) ||
                accountEpochRef.current !== resumeEpoch ||
                (reactionOpSeqByGameRef.current.get(targetGameId) ?? 0) !== resumeSeq ||
                (resumeReactionToken !== undefined &&
                  reactionOrderRef.current?.current(targetGameId) !== resumeReactionToken)
              ) {
                return;
              }
              if (resumeReactionToken !== undefined) {
                reactionOrderRef.current?.onFailure?.(targetGameId, resumeReactionToken);
              }
              showToast(t('Could not save reaction. Please try again.'), 'error', 'feedback');
            }
          },
        });

      // Confirmed cloud guests open the popup sign-in modal immediately without flashing an
      // error, firing a doomed 401, or incrementing `reactionOpSeqByGameRef` (which would
      // discard an in-flight public like-count hydration).
      if (canUseSignInModal && isConfirmedCloudGuest()) {
        promptSignInAndReplay();
        return;
      }

      const opSeq = (reactionOpSeqByGameRef.current.get(targetGameId) ?? 0) + 1;
      reactionOpSeqByGameRef.current.set(targetGameId, opSeq);
      const reactionToken = reactionOrderRef.current?.begin(targetGameId);

      // In cloud mode, never pollute unscoped guest localStorage before an account scope exists.
      if (!isCloudMode || scopeAtStart) {
        writeStoredGameReaction(targetGameId, next, undefined, scopeAtStart);
      }
      setReaction(next);
      clearLikeBurstTimer();
      if (next === 'like') {
        likeBurstSeqRef.current += 1;
        setLikeBurst({ id: likeBurstSeqRef.current, surface });
        likeBurstTimerRef.current = window.setTimeout(() => {
          likeBurstTimerRef.current = null;
          setLikeBurst(null);
        }, LIKE_BURST_DURATION_MS);
      } else {
        setLikeBurst(null);
      }
      if (gameSnapshot.source !== 'community' || isCloudMode) {
        void gameApi
          .react(targetGameId, desiredApiValue, gameSnapshot.source, {
            suppressAuthRecovery: canUseSignInModal,
          })
          .then(updated => {
            if (!isCurrentPrivateStorageEpoch(storageEpoch) || accountEpochRef.current !== epochAtStart) {
              return;
            }
            const superseded =
              reactionToken !== undefined &&
              reactionOrderRef.current?.current(targetGameId) !== reactionToken;
            if (
              (reactionOpSeqByGameRef.current.get(targetGameId) ?? 0) !== opSeq ||
              superseded
            ) {
              if (superseded && reactionToken !== undefined) {
                reactionOrderRef.current?.onSupersededResult?.(targetGameId, reactionToken);
              }
              return;
            }
            const baseGame =
              latestGameRef.current.id === targetGameId ? latestGameRef.current : gameSnapshot;
            cardSyncSeqByGameRef.current.set(
              targetGameId,
              (cardSyncSeqByGameRef.current.get(targetGameId) ?? 0) + 1,
            );
            const merged = mergeGameInteraction(baseGame, updated);
            const authoritative = apiValueToReaction(merged.reaction);
            if (!isCloudMode || scopeAtStart) {
              writeStoredGameReaction(targetGameId, authoritative, undefined, scopeAtStart);
            }
            if (currentGameIdRef.current === targetGameId) {
              setReaction(authoritative);
            }
            if (reactionToken !== undefined) {
              onGameUpdatedRef.current?.(merged, reactionToken);
            } else {
              onGameUpdatedRef.current?.(merged);
            }
          })
          .catch((error: unknown) => {
            if (!isCloudMode || isDeferredP2Error(error)) {
              /* Offline/local mode keeps best-effort localStorage persistence. */
              return;
            }
            const status = error && typeof error === 'object' && 'status' in error
              ? Number((error as { status?: unknown }).status) : 0;
            const currentStorage = isCurrentPrivateStorageEpoch(storageEpoch);
            // A 401 can itself retire the local scope. Still offer sign-in for
            // that click, but never restore its former account's reaction.
            const expiredHere = status === 401 && getPrivateSwrIdentity() === null;
            if (
              (!currentStorage && !expiredHere) ||
              accountEpochRef.current !== epochAtStart ||
              (reactionOpSeqByGameRef.current.get(targetGameId) ?? 0) !== opSeq ||
              (reactionToken !== undefined &&
                reactionOrderRef.current?.current(targetGameId) !== reactionToken)
            ) {
              /* A newer click (on either surface) or account switch already superseded this failed mutation. */
              return;
            }
            const rollback = !currentStorage ? null :
              trustCardViewerState && latestGameRef.current.id === targetGameId
                ? apiValueToReaction(latestGameRef.current.reaction)
                : previous;
            if (currentStorage && scopeAtStart) {
              writeStoredGameReaction(targetGameId, rollback, undefined, scopeAtStart);
            }
            if (reactionToken !== undefined) {
              reactionOrderRef.current?.onFailure?.(targetGameId, reactionToken);
            }
            if (!mountedRef.current) {
              return;
            }
            if (currentGameIdRef.current === targetGameId) {
              setReaction(rollback);
              setLikeBurst(null);
            }
            if (status === 401) {
              if (canUseSignInModal) {
                markHostedAccountSignedOut();
              }
              if (promptSignInAndReplay()) {
                return;
              }
            }
            showToast(
              status === 401
                ? t('Sign in to save your reaction.')
                : t('Could not save reaction. Please try again.'),
              'error',
              'feedback',
            );
          });
      }
    },
    [clearLikeBurstTimer, isCloudMode, reaction, showToast, t, trustCardViewerState],
  );

  const handleToggleFullscreen = useCallback(() => {
    clearFullscreenFallback();
    const activeFs = document.fullscreenElement;
    if (
      nativeFullscreen
      || (activeFs && (activeFs === viewportRef.current || activeFs === stageRootRef.current))
    ) {
      void document.exitFullscreen?.();
      setFallbackFullscreen(false);
      return;
    }
    if (fallbackFullscreen) {
      setFallbackFullscreen(false);
      return;
    }
    const target = viewportRef.current ?? stageRootRef.current;
    if (
      target
      && typeof target.requestFullscreen === 'function'
      && document.fullscreenEnabled !== false
    ) {
      // Only the first of rejection or timeout may activate this request's fallback.
      const activateFallback = () => {
        if (fullscreenFallbackTimerRef.current !== timer) return;
        clearFullscreenFallback();
        const currentFs = document.fullscreenElement;
        if (currentFs !== target && currentFs !== stageRootRef.current) {
          setFallbackFullscreen(true);
        }
      };
      const timer = window.setTimeout(activateFallback, 120);
      fullscreenFallbackTimerRef.current = timer;
      try {
        Promise.resolve(target.requestFullscreen()).catch(activateFallback);
      } catch {
        activateFallback();
      }
      return;
    }
    setFallbackFullscreen(true);
  }, [clearFullscreenFallback, fallbackFullscreen, nativeFullscreen]);

  const handleWheelSwitch = useCallback(
    (event: ReactWheelEvent<HTMLElement>) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('.om-gf-info-card, .om-gf-more-menu')) return;
      // A rail moved out to a scrolling slot (short window) scrolls itself instead of switching games.
      const slot = target?.closest<HTMLElement>('.om-remix-rail-slot');
      if (slot && slot.scrollHeight > slot.clientHeight) return;
      if (Math.abs(event.deltaY) < 30 || Math.abs(event.deltaY) < Math.abs(event.deltaX)) {
        return;
      }
      const now = Date.now();
      if (now < wheelCooldownUntilRef.current) return;
      if (event.deltaY < 0 && !canGoPrevious) return;
      wheelCooldownUntilRef.current = now + WHEEL_SWITCH_COOLDOWN_MS;
      if (event.deltaY > 0) triggerNext();
      else triggerPrevious();
    },
    [canGoPrevious, triggerNext, triggerPrevious],
  );

  // Touch & pointer swipe on rail/dock/swipe-strip (never hijacks game canvas pointer input).
  const onSwipePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse') return;
    pointerSwipeRef.current = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
  };

  const onSwipePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = pointerSwipeRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    const dy = event.clientY - drag.startY;
    const dx = event.clientX - drag.startX;
    if (Math.abs(dy) >= 20 && Math.abs(dy) > Math.abs(dx) * 1.2) {
      if (dy < 0) setSwipeHint('next');
      else setSwipeHint(canGoPrevious ? 'previous' : null);
    } else {
      setSwipeHint(null);
    }
  };

  const onSwipePointerEnd = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = pointerSwipeRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    pointerSwipeRef.current = null;
    setSwipeHint(null);
    const dy = event.clientY - drag.startY;
    const dx = event.clientX - drag.startX;
    if (Math.abs(dy) >= SWIPE_THRESHOLD_PX && Math.abs(dy) > Math.abs(dx) * 1.2) {
      if (dy < 0) triggerNext();
      else triggerPrevious();
    }
  };

  const localizedTitle = game.i18n?.[locale]?.title || game.title;
  const localizedDesc = game.i18n?.[locale]?.description || game.description;
  const localizedControls = game.i18n?.[locale]?.controls || game.controls;
  const isLiked = reaction === 'like';
  const isDisliked = reaction === 'dislike';
  const seededBaseline = useMemo(
    () => computeSeededLikeBaseline(game),
    [game.id, game.likes, game.plays, game.source, game.tags],
  );
  const serverLiked = game.reaction === 1 ? 1 : 0;
  const likeDelta = (isLiked ? 1 : 0) - serverLiked;
  const displayLikes = Math.max(0, seededBaseline + (game.likes || 0) + likeDelta);
  const formattedLikes = formatFeedLikeCount(displayLikes, locale);
  const volumePct = audioPref.muted ? 0 : Math.round(clampVolume(audioPref.volume) * 100);
  const audioIcon =
    audioPref.muted || volumePct === 0
      ? 'volume-mute-line'
      : volumePct < 50
        ? 'volume-down-line'
        : 'volume-up-line';

  const githubStarsLabel = githubStars === null
    ? undefined
    : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(githubStars);

  const carouselVisible =
    nudgeVisible
    && !nudgeDismissed
    && !infoOpen
    && !isFullscreen
    && !activeBackgroundLoading
    && readyForNudge;

  const nudgeItems = useMemo<FeedNudgeItem[]>(() => {
    const list: FeedNudgeItem[] = [];
    if (highIntentReached) {
      if (game.source !== 'mine') {
        const signInToRemix = isCloudMode && !isSignedIn ? () => {
          const hookId = 'template_use';
          const entryId = newTrackingId();
          trackV2ElementClicked(
            {
              page: 'explore',
              area: 'game_gallery',
              element: 'sign_in',
              work_id: game.id,
              hook_id: 'onboarding_signin',
              entry_id: entryId,
            },
            { studio: 'game', workType: 'game' },
          );
          sendMotionReport('ui_click', { page_name: 'creative_studio', area: 'game_detail', element: 'sign_in', studio_id: 'game', hook_id: hookId, entry_id: entryId });
          void startAccountLogin({ hookId, entryId, studioId: 'game' }).catch(() => toast.showToast(t('Could not update account'), 'error'));
        } : undefined;
        if (canRemix && onRemix) {
          list.push({
            id: 'remix-convert',
            icon: 'sparkling-fill',
            label: t(isSignedIn ? '1-Click Remix' : '1-Click Remix & Sign In'),
            badge: t('Remix', undefined, 'game'),
            tone: 'accent',
            onAction: signInToRemix ?? onRemix,
          });
        } else if (!isSignedIn && (signInToRemix || onSignIn)) {
          list.push({
            id: 'remix-convert',
            icon: 'sparkling-fill',
            label: t('Sign in to save & remix'),
            badge: t('Sign in'),
            tone: 'accent',
            onAction: signInToRemix ?? onSignIn,
          });
        }
      }
    }
    if (!isLiked) {
      list.push({
        id: 'like',
        icon: 'thumb-up-fill',
        label: t('Enjoying this game?'),
        badge: t('Like'),
        tone: 'like',
        onAction: () => handleReact('like', 'rail'),
      });
    }
    list.push({
      id: 'github',
      icon: 'github',
      label: t('Star us on GitHub'),
      badge: githubStarsLabel,
      tone: 'github',
      href: OPENDESIGN_GITHUB_REPOSITORY,
    });
    if (extraNudges?.length) {
      list.push(...extraNudges);
    }
    return list;
  }, [
    canRemix,
    extraNudges,
    game.source,
    githubStarsLabel,
    handleReact,
    highIntentReached,
    isCloudMode,
    isLiked,
    isSignedIn,
    onRemix,
    onSignIn,
    toast.showToast,
    t,
  ]);

  const legacyOrientation =
    viewportOverride === 'tablet'
      ? 'tablet'
      : viewportOverride === 'mobile' || game.orientation === 'portrait'
        ? 'portrait'
        : 'landscape';

  const isLikeNudgeActive = carouselVisible && activeNudgeId === 'like' && !isLiked;
  const isRemixNudgeActive = carouselVisible && activeNudgeId === 'remix-convert';

  return (
    <div className="om-gf-anchor">
      <StudioToastViewport toasts={toast.toasts} dismissToast={toast.dismissToast} />
      <div
        className="om-gf-container"
        data-fallback-fullscreen={fallbackFullscreen || undefined}
      >
        <div
          ref={stageRootRef}
          className="om-gf-shell"
          data-game-feed-stage
          data-game-id={game.id}
          data-fullscreen={isFullscreen || undefined}
          onWheel={handleWheelSwitch}
        >
      <div ref={viewportRef} className="om-gf-viewport" data-nudge-space={!nudgeDismissed && !isFullscreen || undefined}>
        {isFullscreen && (
          <Button
            variant="plain"
            type="button"
            className="om-gf-fs-exit"
            aria-label={t('Exit full screen')}
            onClick={handleToggleFullscreen}
          >
            <RiFullscreenExitLine size={14} />
            <span>{t('Exit full screen')}</span>
          </Button>
        )}

        {cycledNotice && (
          <div className="om-gf-top-pill" role="status" aria-live="polite">
            <RiSparklingFill size={12} />
            <span>{t('New shuffled round')}</span>
          </div>
        )}

        {swipeHint && (
          <div className="om-gf-swipe-hint-pill" aria-live="polite">
            <RiArrowDownSLine size={14} className={swipeHint === 'previous' ? 'om-gf-chevron-up' : undefined} />
            <span>
              {t(swipeHint === 'next' ? 'Release for next game' : 'Release for previous game')}
            </span>
          </div>
        )}

        <div className="om-gf-stage-area">
          {stageOverride ? (
            <div
              className="om-gf-frame-card"
              data-orientation={game.orientation ?? 'landscape'}
              data-slot-state="active"
              data-stage-override
            >
              {stageOverride}
            </div>
          ) : useWarmFramePool ? (
            <GameFeedFramePool
              activeGame={game}
              nextGame={nextGame}
              nextGames={nextGames}
              previousGame={previousGame}
              transitionDirection={transitionDirection}
              audioPref={audioPref}
              reloadEpochById={localReloadById}
              viewportOverride={viewportOverride}
              loadScene={loadScene}
              activeIframeRef={syncedPoolIframeRef}
              bridgeToken={bridgeToken}
              onActiveFrameLoad={onActiveFrameLoad}
              onNext={triggerNext}
              onActiveBackgroundLoadingChange={setActiveBackgroundLoading}
              onActiveLoadedChange={setActiveLoaded}
              onActivePlayOutcome={onActivePlayOutcome}
            />
          ) : (
            <div
              key={game.id}
              className="om-gf-frame-card"
              data-orientation={legacyOrientation}
              data-slot-state="active"
              data-entering={transitionDirection ?? undefined}
            >
              {children}
            </div>
          )}
        </div>

        {/* Non-blocking bottom edge strip for quick mobile touch swipe without interfering with canvas */}
        <div
          className="om-gf-swipe-strip"
          aria-hidden="true"
          onPointerDown={onSwipePointerDown}
          onPointerMove={onSwipePointerMove}
          onPointerUp={onSwipePointerEnd}
          onPointerCancel={onSwipePointerEnd}
        />

        {showNextTip && (
          <Button
            variant="plain"
            type="button"
            className="om-gf-stage-tip"
            data-kind="next"
            onClick={triggerNext}
          >
            <RiArrowDownSLine size={14} />
            <span>{t('Click or swipe for next game')}</span>
          </Button>
        )}

        <GameFeedNudgeCarousel
          items={nudgeItems}
          visible={carouselVisible}
          onActiveChange={item => setActiveNudgeId(item?.id ?? null)}
          onDismiss={() => {
            setNudgeDismissed(true);
            writeSessionBool(NUDGE_DISMISSED_SESSION_KEY);
          }}
        />

        {infoOpen && (
          <section
            className="om-gf-info-card"
            aria-label={t('Game info')}
          >
            <div className="om-gf-info-head">
              <h3 className="om-gf-info-title">{localizedTitle}</h3>
              <Button
                variant="plain"
                className="om-gf-info-close"
                aria-label={t('Close')}
                onClick={() => setInfoOpen(false)}
              >
                <RiCloseLine size={14} />
              </Button>
            </div>

            <div className="om-gf-info-badges">
              {isTopEarningGame(game) && (
                <span className="om-gf-info-badge" data-tone="top">
                  <RiSparklingFill size={11} />
                  <span>{t('Top earning')}</span>
                </span>
              )}
              <span className="om-gf-info-badge">{t(genreLabels[game.genre])}</span>
              <span className="om-gf-info-badge">
                {t(game.orientation === 'portrait' ? 'Portrait' : 'Landscape')}
              </span>
              {libraryCount !== undefined && (
                <span className="om-gf-info-badge">
                  {t('{count} games in library', { count: libraryCount })}
                </span>
              )}
            </div>

            {localizedDesc && <p className="om-gf-info-desc">{localizedDesc}</p>}

            {localizedControls && (
              <div>
                <div className="om-gf-info-controls-label">{t('Controls')}</div>
                <p className="om-gf-info-controls">{localizedControls}</p>
              </div>
            )}

            <GameEarningsNews
              game={game}
              focusOnMount={newsDeepLink && game.id === initialGameId}
              onRemix={canRemix && onRemix ? () => onRemix('game_news') : undefined}
            />

            {isExternalGame ? (
              <div className="om-gf-audio-external" role="note">
                <RiVolumeUpLine size={14} />
                <span>{t('External game audio is controlled in-game or in your browser tab.')}</span>
              </div>
            ) : (
              <div className="om-gf-audio-row">
                <Button
                  variant="plain"
                  className="om-gf-audio-mute"
                  aria-label={t(audioPref.muted ? 'Unmute' : 'Mute')}
                  aria-pressed={audioPref.muted}
                  onClick={toggleMute}
                >
                  <RemixIcon name={audioIcon} size={15} />
                </Button>
                <Slider
                  label={t('Audio volume')}
                  className="om-gf-audio-slider"
                  value={volumePct}
                  min={0}
                  max={100}
                  step={5}
                  onPreview={next => applyAudio({ muted: next <= 0, volume: next / 100 })}
                  onCommit={next => applyAudio({ muted: next <= 0, volume: next / 100 })}
                />
                <span className="om-gf-audio-pct">{volumePct}%</span>
              </div>
            )}

            <div className="om-gf-info-actions">
              <Button
                variant="plain"
                type="button"
                className={`om-gf-info-pill${likeBurst?.surface === 'info' ? ' om-gf-like-bursting' : ''}`}
                data-active={isLiked ? 'like' : undefined}
                aria-pressed={isLiked}
                onClick={() => handleReact('like', 'info')}
              >
                {isLiked ? <RiThumbUpFill size={14} className="om-gf-like-icon" /> : <RiThumbUpLine size={14} className="om-gf-like-icon" />}
                <span>{t(isLiked ? 'Liked' : 'Like')}</span>
                <span
                  className="om-gf-info-pill-count"
                  data-bouncing={likeBurst ? 'true' : undefined}
                >
                  {formattedLikes}
                </span>
                {likeBurst?.surface === 'info' && renderLikeBurstLayer(likeBurst.id)}
              </Button>
              <Button
                variant="plain"
                type="button"
                className="om-gf-info-pill"
                data-active={isDisliked ? 'dislike' : undefined}
                aria-pressed={isDisliked}
                onClick={() => handleReact('dislike', 'info')}
              >
                {isDisliked ? <RiThumbDownFill size={14} /> : <RiThumbDownLine size={14} />}
                <span>{t(isDisliked ? 'Disliked' : 'Dislike')}</span>
              </Button>
            </div>

            {game.external?.postUrl && (
              <a
                className="om-gf-info-author"
                href={game.external.postUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <RiExternalLinkLine size={12} />
                <span>{t('Original author · {author}', { author: game.external.author })}</span>
              </a>
            )}
          </section>
        )}
      </div>

      {placeRail(
      <aside
        className="om-gf-rail"
        data-share-popover={Boolean(shareControl) || undefined}
        aria-label={t('Game feed controls')}
        onPointerDown={onSwipePointerDown}
        onPointerMove={onSwipePointerMove}
        onPointerUp={onSwipePointerEnd}
        onPointerCancel={onSwipePointerEnd}
      >
        <span className="om-gf-drag-handle" aria-hidden="true" />

        <div className="om-gf-nav-group">
          <div className="om-gf-rail-item" data-action="previous">
            <Tooltip label={`${t('Previous game')} (Alt+↑)`} side="left">
              <Button
                variant="plain"
                className="om-gf-action-btn"
                aria-label={t('Previous game')}
                disabled={!canGoPrevious}
                onClick={triggerPrevious}
              >
                <RiArrowDownSLine size={18} className="om-gf-chevron-up" />
              </Button>
            </Tooltip>
          </div>

          <div className="om-gf-rail-item" data-action="next">
            <Tooltip label={`${t('Next game')} (Alt+↓)`} side="left">
              <Button
                variant="plain"
                className="om-gf-action-btn"
                aria-label={t('Next game')}
                onClick={triggerNext}
              >
                <RiArrowDownSLine size={18} />
              </Button>
            </Tooltip>
          </div>

          {onSurpriseMe && (
            <div className="om-gf-rail-item" data-action="surprise">
              <Tooltip label={t('Surprise me', undefined, 'game')} side="left">
                <Button
                  variant="plain"
                  className="om-gf-action-btn"
                  aria-label={t('Surprise me', undefined, 'game')}
                  onClick={onSurpriseMe}
                >
                  <RiGamepadLine size={18} />
                </Button>
              </Tooltip>
            </div>
          )}
        </div>

        <span className="om-gf-rail-divider" aria-hidden="true" />

        <div className="om-gf-social-group">
          <div className="om-gf-rail-item" data-action="like">
            <Tooltip label={t(isLiked ? 'Liked' : 'Like')} side="left">
              <Button
                variant="plain"
                type="button"
                className={`om-gf-action-btn${likeBurst?.surface === 'rail' ? ' om-gf-like-bursting' : ''}`}
                data-variant="like"
                data-liked={isLiked || undefined}
                data-nudging={isLikeNudgeActive ? 'true' : undefined}
                aria-label={t(isLiked ? 'Liked' : 'Like')}
                aria-pressed={isLiked}
                onClick={() => handleReact('like', 'rail')}
              >
                {isLiked ? <RiThumbUpFill size={18} className="om-gf-like-icon" /> : <RiThumbUpLine size={18} className="om-gf-like-icon" />}
                <span
                  className="om-gf-dock-inline-label"
                  data-bouncing={likeBurst?.surface === 'rail' ? 'true' : undefined}
                >
                  {formattedLikes}
                </span>
                {likeBurst?.surface === 'rail' && renderLikeBurstLayer(likeBurst.id)}
              </Button>
            </Tooltip>
            <span
              className="om-gf-rail-label"
              data-liked={isLiked || undefined}
              data-bouncing={likeBurst ? 'true' : undefined}
            >
              {formattedLikes}
            </span>
          </div>

          {canRemix && onRemix && (
            <div className="om-gf-rail-item" data-action="remix">
              <Tooltip label={t('Remix', undefined, 'game')} side="left">
                <Button
                  variant="plain"
                  type="button"
                  className="om-gf-action-btn"
                  data-variant="remix"
                  data-nudging={isRemixNudgeActive ? 'true' : undefined}
                  aria-label={t('Remix', undefined, 'game')}
                  onClick={() => onRemix()}
                >
                  <RiSparklingLine size={17} />
                  <span className="om-gf-dock-inline-label">{t('Remix', undefined, 'game')}</span>
                </Button>
              </Tooltip>
              <span className="om-gf-rail-label">{t('Remix', undefined, 'game')}</span>
            </div>
          )}

          {reskinControl && (
            <div className="om-gf-rail-item" data-action="reskin">
              <Tooltip label={t('1-click reskin')} side="left">
                <Button
                  variant="plain"
                  type="button"
                  className="om-gf-action-btn"
                  data-variant="reskin"
                  data-active={reskinControl.open ? 'true' : undefined}
                  data-testid="feed-rail-reskin"
                  aria-label={t('1-click reskin')}
                  aria-pressed={reskinControl.open}
                  onClick={() => reskinControl.onToggle()}
                >
                  <RiPaletteLine size={17} />
                  <span className="om-gf-dock-inline-label">{t('1-click reskin')}</span>
                </Button>
              </Tooltip>
              <span
                className="om-gf-rail-label"
                data-active={reskinControl.open ? 'true' : undefined}
              >
                {t('1-click reskin')}
              </span>
            </div>
          )}

          {(shareControl || onShare) && (
            <div className="om-gf-rail-item" data-action="share">
              {shareControl ?? (
                <Tooltip label={t('Share')} side="left">
                  <Button
                    variant="plain"
                    className="om-gf-action-btn"
                    aria-label={t('Share')}
                    onClick={onShare}
                  >
                    <RiShareForwardLine size={17} />
                  </Button>
                </Tooltip>
              )}
              <span className="om-gf-rail-label">{t('Share')}</span>
            </div>
          )}

          <div className="om-gf-rail-item" data-action="more">
            <Popover
              open={moreOpen}
              onOpenChange={setMoreOpen}
              side="left"
              align="end"
              initialFocus={false}
              aria-label={t('More actions')}
              tooltip={t('More actions')}
              renderPanel={<MenuPanel data-menu-layout="custom" />}
              className="motion-positioned-menu om-gf-more-popover"
              trigger={
                <Button
                  variant="plain"
                  className="om-gf-action-btn"
                  data-active={moreOpen || undefined}
                  aria-label={t('More actions')}
                  aria-expanded={moreOpen}
                >
                  <RiMoreLine size={18} />
                </Button>
              }
            >
              <div className="om-gf-more-menu" role="menu" aria-label={t('More actions')}>
                {isExternalGame ? (
                  <div className="om-gf-audio-external" role="note">
                    <RiVolumeUpLine size={14} />
                    <span>{t('External game audio is controlled in-game or in your browser tab.')}</span>
                  </div>
                ) : (
                  <div className="om-gf-audio-row">
                    <Button
                      variant="plain"
                      className="om-gf-audio-mute"
                      aria-label={t(audioPref.muted ? 'Unmute' : 'Mute')}
                      aria-pressed={audioPref.muted}
                      onClick={toggleMute}
                    >
                      <RemixIcon name={audioIcon} size={15} />
                    </Button>
                    <Slider
                      label={t('Audio volume')}
                      className="om-gf-audio-slider"
                      value={volumePct}
                      min={0}
                      max={100}
                      step={5}
                      onPreview={next => applyAudio({ muted: next <= 0, volume: next / 100 })}
                      onCommit={next => applyAudio({ muted: next <= 0, volume: next / 100 })}
                    />
                    <span className="om-gf-audio-pct">{volumePct}%</span>
                  </div>
                )}

                <div className="om-gf-more-sep" role="separator" />

                <Button
                  variant="plain"
                  type="button"
                  role="menuitem"
                  className="om-gf-menu-item"
                  onClick={() => {
                    setMoreOpen(false);
                    if (reloadKey === undefined) {
                      setLocalReloadById(prev => ({ ...prev, [game.id]: (prev[game.id] ?? 0) + 1 }));
                    }
                    onReplay();
                  }}
                >
                  <RiRefreshLine size={15} />
                  <span>{t('Replay')}</span>
                </Button>

                <Button
                  variant="plain"
                  type="button"
                  role="menuitem"
                  className="om-gf-menu-item"
                  data-active={infoOpen || undefined}
                  onClick={() => {
                    setMoreOpen(false);
                    setInfoOpen(v => !v);
                  }}
                >
                  <RiInformationLine size={15} />
                  <span>{t('Game info')}</span>
                </Button>

                <Button
                  variant="plain"
                  type="button"
                  role="menuitem"
                  className="om-gf-menu-item"
                  data-active={isFullscreen || undefined}
                  onClick={() => {
                    setMoreOpen(false);
                    handleToggleFullscreen();
                  }}
                >
                  {isFullscreen ? <RiFullscreenExitLine size={15} /> : <RiFullscreenLine size={15} />}
                  <span>{t(isFullscreen ? 'Exit full screen' : 'Full screen')}</span>
                </Button>

                {onOpenExternal && (
                  <Button
                    variant="plain"
                    type="button"
                    role="menuitem"
                    className="om-gf-menu-item"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenExternal();
                    }}
                  >
                    <RiExternalLinkLine size={15} />
                    <span>{t('Open external')}</span>
                  </Button>
                )}

                {onOpenInGameStudio && (
                  <Button
                    variant="plain"
                    type="button"
                    role="menuitem"
                    className="om-gf-menu-item"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenInGameStudio();
                    }}
                  >
                    <RiGamepadLine size={15} />
                    <span>{t('Open in Game Studio')}</span>
                  </Button>
                )}

                {onShare && !shareControl && (
                  <Button
                    variant="plain"
                    type="button"
                    role="menuitem"
                    className="om-gf-menu-item om-gf-menu-item-share"
                    onClick={() => {
                      setMoreOpen(false);
                      onShare();
                    }}
                  >
                    <RiShareForwardLine size={15} />
                    <span>{t('Share')}</span>
                  </Button>
                )}

                <Button
                  variant="plain"
                  type="button"
                  role="menuitem"
                  className="om-gf-menu-item"
                  data-active={isDisliked || undefined}
                  onClick={() => {
                    handleReact('dislike');
                    setMoreOpen(false);
                  }}
                >
                  {isDisliked ? <RiThumbDownFill size={15} /> : <RiThumbDownLine size={15} />}
                  <span>{t(isDisliked ? 'Disliked' : 'Dislike')}</span>
                </Button>

                {game.external?.postUrl && (
                  <>
                    <div className="om-gf-more-sep" role="separator" />
                    <a
                      role="menuitem"
                      className="om-gf-menu-item"
                      href={game.external.postUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setMoreOpen(false)}
                    >
                      <RiExternalLinkLine size={15} />
                      <span>{t('Original author · {author}', { author: game.external.author })}</span>
                    </a>
                  </>
                )}
              </div>
            </Popover>
            <span className="om-gf-rail-label">{t('More')}</span>
          </div>
        </div>
      </aside>
      )}
        </div>
      </div>
    </div>
  );
}
