import { SectionErrorBoundary } from '../../components/SectionErrorBoundary';
import { StageFilterSearch } from '../../components/ui/StageFilterSearch';
import { Modal } from 'open-design-ui/modal';
import { Alert } from 'open-design-ui/alert';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Input } from 'open-design-ui/input';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createPortal, preconnect } from 'react-dom';
import { gameGenres, gameSettings, gameStyles, isReadyBuiltInTemplate, type GameCard, type GameCreated, type GameGenre, type GameSetting, type GameStyle } from '../../../../shared/game-contract';
import { galleryGenreId, galleryGenres } from '../../../../shared/game-gallery';
import { gameTag, gameTagLabel } from '../../../../shared/game-tags';
import { buildSuperAgentHandoff } from '../../../../shared/capability-hub';
import type { AccountSummary } from '../../../../shared/provider-directory';
import type { WebPublishStatusResponse } from '../../../../shared/web-publish';
import { preservePresentation } from '../../../../shared/workspace-url';
import { GameShareStatsCard } from '../../components/GameShareStatsCard';
import { StudioToastViewport } from '../../components/StudioToastViewport';
import { WebPublishPopover } from '../../components/WebPublishPopover';
import { gameSharePlayCounts, normalizeWebPublishStats } from '../../components/webPublishStats';
import { useToast } from '../../hooks/useToast';
import { useI18n } from '../../i18n/I18n';
import { trailerStepLabel } from './trailerStepLabel';
import { useStudioGameCatalog } from './useStudioGameCatalog';
import { useCloudFeatureEnabled } from '../../utils/cloudFeatures';
import { useCloudDisklessMode } from '../../utils/cloudRuntime';
import { useDeferredIframeSource } from '../../utils/useDeferredIframeSource';
import { RemixIcon } from '../../icons/RemixIcons';
import { openEntitlementModal, useCloudWebMode, type EntitlementHookId } from '../entitlementModalBus';
import { currentReturnToPath } from '../authRecoveryStore';
import { usePendingGameRemix, type CloudGameSignInModalRequest } from './usePendingGameRemix';
import { markHostedAccountSignedOut, upgradePlan, useAccountSignIn, useAccountSummary } from '../AccountSettings';
import { ProjectPresenceBar, ProjectVisibilityControl } from '../ProjectCollabControls';
import {
  YEAR_END_CAMPAIGN,
  campaignPricingUrl,
  newCampaignEntryId,
  pricingLinkTargetProps,
  useBlackFridayActive,
} from '../campaignAttribution';
import { routeUpgradeClick } from '../upgradeRouting';
import { clearActiveTemplateAttribution, rememberActiveTemplateAttribution, setPendingAttribution, useCheckoutReturnRefresh } from '../entitlementAttribution';
import { attributedGameIdFor, gameModalTrackingExtras, gameStudioAttribution, safeGameAttributionId, syncOpenedGameAttribution } from './gameAttribution';
import {
  detectMonetizationGateFromError,
  openMonetizationGate,
  type MonetizationGateRequest,
} from '../monetization/monetizationGateBus';
import { StudioFreeGateCard } from '../monetization/StudioFreeGateCard';
import {
  reportEntitlementGateClick,
  reportEntitlementGateView,
  reportEntitlementModalClick,
  reportEntitlementModalView,
} from '../pageTracking';
import { trackV2ElementClicked, trackV2ElementViewed } from '../trackingV2';
import { normalizeHookId, sanitizeV2EntityId } from '../../../../tracking/v2/contract.ts';
import { useOptionalWorkspaceChrome } from '../WorkspaceChromeContext';
import { isDeferredP2Error } from '../p2Deferred';
import { projectHref } from '../workspaceRouting';
import { Tooltip } from '../../components/ui/Tooltip';
import { isolatedPreviewOrigin } from '../../player/lib/previewLease';
import { isExternalEmbedRemixBlocked, useExternalPlayableGames, warmExternalGameOrigins } from './externalPlayableGames';
import { GameMasonry, orderGameGalleryDefault } from './GameMasonry';
import { gamesByDate } from './gameCatalogValidation';
import { GameFeedStage, type GameReactionOrder } from './GameFeedStage';
import { canPromptGameInteractionSignIn, isConfirmedCloudGuest, openGameInteractionSignIn, requireGameRemixSignIn } from './gameAuthPrompt';
import { useGameFeedController, type FeedTransitionDirection } from './gameFeedEngine';
import { bundledGames, communityGames, communityRemixPrompt, composeBrief, coverUrl, firstSendRequestId, formatPlays, gameApi, gameRemixIntent, gameSource, isIsolatedGameFrame, isPlayableRemixDraft, isTopEarningGame, mergeGameInteraction, applyScopedInteractionPatch, pickFavoritePatch, pickPlayPatch, pickReactionPatch, mergeCardFields, storedInstruction, genreCovers, genreLabels, settingCovers, styleCovers, genrePlaceholders, isLocalOnly, playableUrl, studioFrameUrl, recordsGamePlay, applyCloudInteractionPatches, rememberInstruction, settingLabels, styleLabels, TOP_EARNING_TAG, type GameInteractionPatch, type GameInteractionSummary } from './gameCatalog';
import { buildGameSearchCreatePrompt, popularGameSearchTopics, searchGamesWithFallback } from './gameSearch';
import { GameSearchRecovery } from './GameSearchRecovery';
import { gameStatusBadge } from './gameStatusBadge';
import { buildGameContextTags, buildGameHiddenInstructions, buildGameUserPrompt, toGameArtifact, toGameCapabilityRef } from './gameSuperAgent';
import { optionId as optionFilter } from '../reporting';
import {
  GAME_SEARCH_SETTLE_MS,
  isReportableGameSearchQuery,
  reportGameAction,
  reportGameClick,
  reportGameCreate,
  reportGameDetailShown,
  reportGameHandoffShown,
  reportGameInstructionCopyAttempt,
  reportGameSearch,
} from './gameTracking';
import { newTrackingId } from '../reporting';
import { trackV2WorkLoadFinished } from '../trackingV2';
import { generateRandomUuid } from '../../../../tracking/v2/contract.ts';
import '../monetization/monetizationGate.css';
import '../sceneDiscovery.css';
import './gameStudio.css';
import { publicUrl } from '../../utils/publicBase';

type Menu = 'genre' | 'style' | 'setting';
type Sort = 'relevance' | 'plays' | 'newest';
type InteractionWriteField = 'reaction' | 'favorite' | 'play';
type InteractionWriteSeq = Record<InteractionWriteField, number>;
const ZERO_WRITE_SEQ: InteractionWriteSeq = { reaction: 0, favorite: 0, play: 0 };
type GameAuthAction = 'create' | 'remix' | 'trailer' | 'reaction' | 'assets';
type GameAuthRequest = {
  action: GameAuthAction;
  hookId: EntitlementHookId;
  reauth: boolean;
  gameId?: string;
  workGameId?: string;
  onSignedIn?: () => void | Promise<unknown>;
};

const pending = (game: GameCard) => game.source === 'mine' && (game.status === 'draft' || game.status === 'building') && !isPlayableRemixDraft(game);

type ErrorShape = {
  status?: unknown;
  statusCode?: unknown;
  code?: unknown;
  errorCode?: unknown;
  sessionExpired?: unknown;
  message?: unknown;
};

function normalizeErrorShape(error: unknown): {
  status?: number;
  code?: string;
  sessionExpired: boolean;
  message: string;
} | null {
  if (!error || typeof error !== 'object') return null;
  const candidate = error as ErrorShape;
  const status = typeof candidate.status === 'number'
    ? candidate.status
    : typeof candidate.statusCode === 'number'
      ? candidate.statusCode
      : undefined;
  const rawCode = typeof candidate.code === 'string' && candidate.code.trim()
    ? candidate.code.trim()
    : typeof candidate.errorCode === 'string' && candidate.errorCode.trim()
      ? candidate.errorCode.trim()
      : undefined;
  const message = typeof candidate.message === 'string' ? candidate.message.trim() : '';
  return {
    status,
    code: rawCode,
    sessionExpired: candidate.sessionExpired === true,
    message,
  };
}

/** Detects 401 / AUTH_REQUIRED / expired-session errors so Game Studio opens the sign-in modal instead of a raw error toast. */
export function isAuthRequiredError(error: unknown): boolean {
  const normalized = normalizeErrorShape(error);
  if (!normalized) return false;
  if (normalized.status !== undefined && normalized.status >= 500) return false;
  if (normalized.status === 401 || normalized.sessionExpired) return true;
  const code = (normalized.code ?? '').toUpperCase();
  if (
    code === 'AUTH_REQUIRED'
    || code === 'UNAUTHORIZED'
    || code === 'UNAUTHENTICATED'
    || code === 'SESSION_EXPIRED'
    || code === 'REAUTH_REQUIRED'
  ) {
    return true;
  }
  const message = normalized.message.toLowerCase();
  return (
    message.includes('auth_required')
    || message.includes('authentication required')
    || message.includes('sign in required')
    || message.includes('please sign in')
    || message.includes('session expired')
    || message.includes('unauthorized')
  );
}

/** Classifies billing, quota, concurrency, and Free/Go plan entitlement errors into a Game Studio monetization gate request. */
export function detectGameMonetizationGate(
  error: unknown,
  modality: 'all' | 'video' = 'all',
): MonetizationGateRequest | null {
  const normalized = normalizeErrorShape(error);
  if (!normalized) return null;
  if (normalized.status !== undefined && normalized.status >= 500) return null;

  const baseGate = detectMonetizationGateFromError({
    status: normalized.status,
    code: normalized.code,
    message: normalized.message,
  });
  if (baseGate) {
    return {
      ...baseGate,
      pageName: 'creative_studio',
      studioId: 'game',
      modality,
    };
  }

  const code = (normalized.code ?? '').toLowerCase();
  const message = normalized.message.toLowerCase();
  const planRestricted =
    code === 'plan_required'
    || code === 'upgrade_required'
    || code === 'media_not_included'
    || code === 'entitlement_required'
    || code === 'plus_required'
    || message.includes('requires opendesign plus')
    || message.includes('upgrade to plus')
    || message.includes('not included in your plan')
    || (normalized.status === 403 && (message.includes('plus') || message.includes('upgrade') || message.includes('entitlement')));
  if (planRestricted) {
    return {
      kind: 'balance',
      reason: 'plan_not_included',
      hookId: 'studio_free_gate',
      pageName: 'creative_studio',
      studioId: 'game',
      modality,
    };
  }

  return null;
}

function isReauthError(error: unknown, account: AccountSummary | null): boolean {
  if (account?.state === 'reauth-required') return true;
  const normalized = normalizeErrorShape(error);
  if (!normalized) return false;
  if (normalized.sessionExpired) return true;
  const code = (normalized.code ?? '').toUpperCase();
  if (code === 'SESSION_EXPIRED' || code === 'REAUTH_REQUIRED') return true;
  return normalized.message.toLowerCase().includes('session expired');
}

/**
 * Game Studio. The page is the game market; the composer is docked at the bottom. Picking a genre, style and
 * setting (and optionally one line of text) creates a local game draft and hands it off to Super Agent (or the
 * user's external MCP Agent) to build, validate and publish through the OpenMotion MCP game tools. Drafts refresh
 * until the Agent finishes, so their state changes here without reloading.
 */
export function GameStudio({
  onExplore,
  onOpenMcp,
  initialGameId = null,
}: {
  onExplore: () => void;
  onOpenMcp: () => void;
  initialGameId?: string | null;
}) {
  const { t, locale } = useI18n();
  const chrome = useOptionalWorkspaceChrome();
  const cloud = useCloudWebMode();
  const getGameTitle = useGameTitle();
  const toast = useToast();
  const accountSignIn = useAccountSignIn('account', toast.showToast);
  const { account } = accountSignIn.state;
  const [authRequest, setAuthRequest] = useState<GameAuthRequest | null>(null);
  const [genre, setGenre] = useState<GameGenre | null>('shooter');
  const [style, setStyle] = useState<GameStyle | null>(null);
  const [setting, setSetting] = useState<GameSetting | null>(null);
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');
  // Portrait games default to a playable ad.
  const [playableAd, setPlayableAd] = useState(true);
  const adBuild = orientation === 'portrait' && playableAd;
  const explicitGameOptions = useRef(new Set<string>());
  const [prompt, setPrompt] = useState('');
  const [menu, setMenu] = useState<Menu>('genre');
  const [submitting, setSubmitting] = useState(false);
  const isCloudMode = useCloudDisklessMode();
  const sharePlayStatsEnabled = useCloudFeatureEnabled('sharePlayStats');
  const [games, setGames] = useState<GameCard[]>(() => cloud ? [] : bundledGames);
  const [cloudInteractions, setCloudInteractions] = useState<Record<string, Partial<GameInteractionSummary>>>({});
  const hydratedInteractionIds = useRef(new Set<string>());
  // Authoritative write sequence per game id and owned field. A hydration response captured before a newer
  // reaction, favorite or play write landed for that field must never replace what that write settled, while
  // still allowing untouched fields on the same game to hydrate cleanly.
  const interactionWriteSeqRef = useRef(new Map<string, InteractionWriteSeq>());
  const readWriteSeq = (id: string): InteractionWriteSeq => interactionWriteSeqRef.current.get(id) ?? ZERO_WRITE_SEQ;
  const studioMountedRef = useRef(true);
  useEffect(() => {
    studioMountedRef.current = true;
    return () => { studioMountedRef.current = false; };
  }, []);
  const [accountEpoch, setAccountEpoch] = useState(0);
  const accountEpochRef = useRef(0);
  // Shared per-game reaction request sequence across the detail footer and the embedded feed rail,
  // so an older slower reaction response from one surface cannot overwrite a newer click from the other.
  // Tokens are globally monotonic across account switches (`epochStartTokenRef` marks the boundary),
  // so callers never pass a separate child epoch; when a superseding request fails after an earlier
  // request committed (in either arrival order), a monotonic recovery read reconciles PostgreSQL state.
  const reactionTokenCounterRef = useRef(0);
  const epochStartTokenRef = useRef(1);
  const reactionRequestTokenRef = useRef(new Map<string, number>());
  const reactionEpochCountRef = useRef(new Map<string, number>());
  const failedReactionTokenRef = useRef(new Map<string, number>());
  const reactionRecoverySeqRef = useRef(new Map<string, number>());
  const isCloudModeRef = useRef(isCloudMode);
  isCloudModeRef.current = isCloudMode;
  const applyInteractionRef = useRef<
    (
      id: string,
      field: InteractionWriteField,
      patch: GameInteractionPatch,
      epochAtStart?: number,
      reactionToken?: number,
    ) => boolean
  >(() => false);
  const recoverReactionFromServer = (id: string, failedToken: number, epochAtStart: number) => {
    if (!isCloudModeRef.current) return;
    if (
      epochAtStart !== accountEpochRef.current ||
      (reactionRequestTokenRef.current.get(id) ?? 0) !== failedToken
    ) {
      return;
    }
    const recoverySeq = (reactionRecoverySeqRef.current.get(id) ?? 0) + 1;
    reactionRecoverySeqRef.current.set(id, recoverySeq);
    void gameApi
      .interactions([id])
      .then(({ items }) => {
        if (
          epochAtStart !== accountEpochRef.current ||
          (reactionRequestTokenRef.current.get(id) ?? 0) !== failedToken ||
          (reactionRecoverySeqRef.current.get(id) ?? 0) !== recoverySeq
        ) {
          return;
        }
        const summary = items?.[id];
        if (!summary) {
          hydratedInteractionIds.current.delete(id);
          return;
        }
        applyInteractionRef.current(id, 'reaction', pickReactionPatch(summary), epochAtStart, failedToken);
      })
      .catch(() => {
        if (
          epochAtStart !== accountEpochRef.current ||
          (reactionRequestTokenRef.current.get(id) ?? 0) !== failedToken ||
          (reactionRecoverySeqRef.current.get(id) ?? 0) !== recoverySeq
        ) {
          return;
        }
        // Re-queue for the next catalogue hydration poll when immediate recovery fails.
        hydratedInteractionIds.current.delete(id);
      });
  };
  const reactionOrder = useMemo<GameReactionOrder>(
    () => ({
      begin: (id: string) => {
        const next = ++reactionTokenCounterRef.current;
        reactionRequestTokenRef.current.set(id, next);
        reactionEpochCountRef.current.set(id, (reactionEpochCountRef.current.get(id) ?? 0) + 1);
        failedReactionTokenRef.current.delete(id);
        return next;
      },
      current: (id: string) => reactionRequestTokenRef.current.get(id) ?? 0,
      onSupersededResult: (id: string, token: number) => {
        if (token < epochStartTokenRef.current) return;
        const latestToken = reactionRequestTokenRef.current.get(id) ?? 0;
        if (latestToken > token && failedReactionTokenRef.current.get(id) === latestToken) {
          recoverReactionFromServer(id, latestToken, accountEpochRef.current);
        }
      },
      onFailure: (id: string, failedToken: number) => {
        if (
          failedToken < epochStartTokenRef.current ||
          (reactionRequestTokenRef.current.get(id) ?? 0) !== failedToken
        ) {
          return;
        }
        failedReactionTokenRef.current.set(id, failedToken);
        // Only when an earlier reaction request existed in this epoch could a superseded write have
        // committed on the server before or after this failure.
        if ((reactionEpochCountRef.current.get(id) ?? 0) > 1) {
          recoverReactionFromServer(id, failedToken, accountEpochRef.current);
        }
      },
    }),
    [],
  );
  const [offline, setOffline] = useState(false);
  const [deferred, setDeferred] = useState(false);
  const [query, setQuery] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchComposing, setSearchComposing] = useState(false);
  const searchComposingRef = useRef(false);
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState<Sort>('relevance');
  // The open project is tracked by id so polling updates reach it.
  // ?game=<id> opens that game's detail page directly (used by links from Assets and Super Agent).
  const [openId, setOpenIdState] = useState<string | null>(() => initialGameId ?? new URLSearchParams(location.search).get('game'));
  const [trialCard, setTrialCard] = useState<GameCard | null>(null);
  const remixIntent = useRef<ReturnType<typeof gameRemixIntent> | null>(null);
  const remixPending = useRef(false);
  const createRequest = useRef<{ key: string; id: string } | null>(null);
  const setOpenId = (id: string | null, card?: GameCard) => {
    setTrialCard(card?.templatePublicationId ? card : null);
    remixIntent.current = null;
    setOpenIdState(id);
    const url = new URL(location.href);
    if (id) url.searchParams.set('game', id); else url.searchParams.delete('game');
    history.replaceState(history.state, '', url);
  };
  useEffect(() => {
    if (initialGameId) setOpenIdState(initialGameId);
  }, [initialGameId]);
  useEffect(() => {
    const onPopState = () => setOpenIdState(new URLSearchParams(location.search).get('game'));
    addEventListener('popstate', onPopState);
    return () => removeEventListener('popstate', onPopState);
  }, []);
  // The full composer sits at the top of the page. Once it scrolls away, a docked copy floats over the bottom edge: one line
  // while scrolling down, full size while scrolling up. It overlays the page, so its size never moves the content.
  const [scrolledUp, setScrolledUp] = useState(false);
  const [heroVisible, setHeroVisible] = useState(true);
  const [filtersStuck, setFiltersStuck] = useState(false);
  const hero = useRef<HTMLElement>(null);
  const filtersSentinel = useRef<HTMLDivElement>(null);
  const [toggled, setToggled] = useState<boolean | null>(null);
  const [focused, setFocused] = useState(false);
  const root = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null);
  const expanded = toggled ?? (scrolledUp || focused);
  const notify = (message: string, tone: 'info' | 'error') => toast.showToast(message, tone);

  useEffect(() => {
    const onAccountChanged = () => {
      accountEpochRef.current += 1;
      hydratedInteractionIds.current.clear();
      interactionWriteSeqRef.current.clear();
      epochStartTokenRef.current = reactionTokenCounterRef.current + 1;
      reactionRequestTokenRef.current.clear();
      reactionEpochCountRef.current.clear();
      failedReactionTokenRef.current.clear();
      reactionRecoverySeqRef.current.clear();
      setCloudInteractions({});
      setAccountEpoch(accountEpochRef.current);
    };
    window.addEventListener('motion:account-changed', onAccountChanged);
    return () => window.removeEventListener('motion:account-changed', onAccountChanged);
  }, []);

  const hydrateCloudInteractions = (cards: readonly GameCard[], force = false) => {
    if (!isCloudMode) return;
    const missingIds: string[] = [];
    for (const card of cards) {
      if (force || !hydratedInteractionIds.current.has(card.id)) {
        missingIds.push(card.id);
      }
    }
    if (missingIds.length === 0) return;
    const epochAtStart = accountEpochRef.current;
    // Sequence per id & owned field at request time. If a field's sequence advanced while hydration was
    // in flight, skip only that field from the stale snapshot and keep untouched fields.
    const seqAtStart = new Map<string, InteractionWriteSeq>(
      missingIds.map(id => [id, { ...readWriteSeq(id) }]),
    );
    const hasUntouchedField = (id: string) => {
      const current = readWriteSeq(id);
      const start = seqAtStart.get(id) ?? ZERO_WRITE_SEQ;
      return (
        current.reaction === start.reaction ||
        current.favorite === start.favorite ||
        current.play === start.play
      );
    };
    for (let i = 0; i < missingIds.length; i += 100) {
      const chunk = missingIds.slice(i, i + 100);
      for (const id of chunk) hydratedInteractionIds.current.add(id);
      void gameApi
        .interactions(chunk)
        .then(({ items }) => {
          if (accountEpochRef.current !== epochAtStart || !items) return;
          const freshPatches: Array<[string, GameInteractionPatch]> = [];
          for (const [id, item] of Object.entries(items)) {
            const current = readWriteSeq(id);
            const start = seqAtStart.get(id) ?? ZERO_WRITE_SEQ;
            const patch: GameInteractionPatch = {
              ...(current.reaction === start.reaction ? pickReactionPatch(item) : {}),
              ...(current.favorite === start.favorite ? pickFavoritePatch(item) : {}),
              ...(current.play === start.play ? pickPlayPatch(item) : {}),
            };
            if (Object.keys(patch).length > 0) {
              freshPatches.push([id, patch]);
            }
          }
          if (freshPatches.length === 0) return;
          setCloudInteractions(prev => {
            let next = prev;
            for (const [id, patch] of freshPatches) {
              next = applyScopedInteractionPatch(next, id, patch);
            }
            return next;
          });
        })
        .catch(() => {
          if (accountEpochRef.current !== epochAtStart) return;
          // Re-queue ids that still have unhydrated fields so the next refresh can retry them.
          for (const id of chunk) {
            if (hasUntouchedField(id)) hydratedInteractionIds.current.delete(id);
          }
        });
    }
  };

  useEffect(() => {
    if (!isCloudMode) return;
    hydrateCloudInteractions([...communityGames, ...games], true);
  }, [accountEpoch, isCloudMode]);

  const statuses = useRef(new Map<string, GameCard['status']>());
  const loaded = useRef(false), openRef = useRef(openId);
  openRef.current = openId;
  useStudioGameCatalog(isCloudMode ? locale : undefined, deferred, catalog => {
    // A draft that appears without this page creating it was started by an Agent from its own chat (openmotion_game_create).
    // Jump to it when nothing else is open; otherwise point to the side list without interrupting the game being played.
    if (loaded.current) {
      const fresh = catalog.games.find(game => game.source === 'mine' && pending(game) && !statuses.current.has(game.id));
      if (fresh) {
        if (!openRef.current) setOpenId(fresh.id);
        else notify(t('Your Agent started {title}. Find it in My games.', { title: fresh.title }), 'info');
      }
    }
    loaded.current = true;
    // Announce drafts that the Agent finished or abandoned since the last refresh.
    for (const game of catalog.games) {
      const before = statuses.current.get(game.id);
      if (before && before !== game.status && game.source === 'mine') {
        if (game.status === 'published' || game.status === 'ready') notify(t('{title} is ready to play.', { title: game.title }), 'info');
        if (game.status === 'failed') notify(t('{title} could not be finished. Hand it to your Agent again.', { title: game.title }), 'error');
      }
      statuses.current.set(game.id, game.status);
    }
    setGames(catalog.games); setOffline(false);
    hydrateCloudInteractions([...communityGames, ...catalog.games]);
  }, error => {
    setGames(current => current.some(game => game.source === 'mine') ? current : cloud ? [] : bundledGames);
    if (isDeferredP2Error(error)) {
      setDeferred(true);
      setOffline(false);
    } else {
      setOffline(true);
    }
    hydrateCloudInteractions([...communityGames, ...bundledGames]);
  });
  useEffect(() => {
    const sentinel = filtersSentinel.current;
    const scroller = root.current;
    if (!sentinel || !scroller) return;
    const syncStuck = () => {
      const next = scroller.scrollTop > 0 && sentinel.getBoundingClientRect().top <= scroller.getBoundingClientRect().top + 1;
      setFiltersStuck(prev => (prev === next ? prev : next));
    };
    syncStuck();
    scroller.addEventListener('scroll', syncStuck, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(syncStuck) : null;
    observer?.observe(scroller);
    return () => {
      scroller.removeEventListener('scroll', syncStuck);
      observer?.disconnect();
    };
  }, []);
  useEffect(() => {
    const scroller = root.current;
    if (!scroller) return;
    let last = scroller.scrollTop, settledAt = 0;
    const onScroll = () => {
      const top = scroller.scrollTop;
      // Ignore small movements and anything within 250 ms of the previous change so the dock never oscillates.
      if (performance.now() - settledAt < 250) { last = top; return; }
      if (top < last - 24) { setScrolledUp(true); settledAt = performance.now(); }
      else if (top > last + 24) { setScrolledUp(false); settledAt = performance.now(); }
      else return;
      if (Math.abs(top - last) > 6) setToggled(null);
      last = top;
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    const observer = new IntersectionObserver(([entry]) => { setHeroVisible(entry.isIntersecting); if (entry.isIntersecting) { setScrolledUp(false); setToggled(null); } }, { root: scroller, threshold: 0.15 });
    if (hero.current) observer.observe(hero.current);
    return () => { scroller.removeEventListener('scroll', onScroll); observer.disconnect(); };
  }, []);
  const update = (card: GameCard) => setGames(list => list.map(game => game.id === card.id ? card : game));
  /**
   * Apply a field-scoped authoritative interaction result — a play ping, a reaction write, a favorite write,
   * or the feed's own reaction update — to the card list and, in cloud mode, to the viewer overlay. Merging
   * only the caller's owned fields guarantees concurrent reaction and favorite writes cannot revert each
   * other, and non-interaction updates (such as trailer polling) never touch this path.
   *
   * `epochAtStart` is the account epoch the requesting code started in, so a response that outlived an
   * account switch drops out instead of describing the new account with the previous one's like, dislike
   * or favorite. Returns whether the update was applied.
   */
  const applyInteraction = (
    id: string,
    field: InteractionWriteField,
    patch: GameInteractionPatch,
    epochAtStart = accountEpochRef.current,
    reactionToken?: number,
  ): boolean => {
    if (epochAtStart !== accountEpochRef.current) return false;
    if (
      field === 'reaction' &&
      reactionToken !== undefined &&
      reactionOrder.current(id) !== reactionToken
    ) {
      return false;
    }
    setGames(list => list.map(game => game.id === id ? mergeGameInteraction(game, patch) : game));
    if (!isCloudMode) return true;
    const current = readWriteSeq(id);
    interactionWriteSeqRef.current.set(id, {
      ...current,
      [field]: current[field] + 1,
    });
    setCloudInteractions(prev => applyScopedInteractionPatch(prev, id, patch));
    return true;
  };
  applyInteractionRef.current = applyInteraction;

  /**
   * Patch the fields a non-interaction update owns (trailer progress) onto the latest card state, so the
   * overlay and the hydration set stay untouched and a stale closure cannot roll other fields back.
   */
  const patchCardFields = <K extends keyof GameCard>(id: string, fields: Pick<GameCard, K>) => {
    setGames(list => list.map(game => game.id === id ? mergeCardFields(game, fields) : game));
  };

  const brief = composeBrief({ prompt, genre, style, setting, multiplayer: false });
  const failure = (error: unknown) => error instanceof TypeError || offline
    ? t('The local game service is not available. Update OpenMotion and try again.')
    : t('The game could not be created: {reason}', { reason: (error as Error).message });
  const notifyCreateFailure = (error: unknown) => {
    if (isDeferredP2Error(error)) {
      setDeferred(true);
      notify(t('Game Studio is coming in Phase 2.'), 'info');
    } else {
      notify(failure(error), 'error');
    }
  };
  const started = (
    created: GameCreated,
    options?: { builtInTemplateRemix?: boolean; openCopy?: boolean; userPrompt?: string; explicitOptionKeys?: string[] },
  ): 'super_agent' | 'detail' => {
    rememberInstruction(created.game.id, created.agentInstruction);
    statuses.current.set(created.game.id, created.game.status);
    setGames(list => [created.game, ...list.filter(game => game.id !== created.game.id)]);
    if (chrome?.openInSuperAgent) {
      if (options?.openCopy) {
        editInSuperAgent(created.game);
        return 'super_agent';
      }
      const displayTitle = getGameTitle(created.game);
      const ready = created.game.status === 'ready' || created.game.status === 'published';
      setOpenIdState(null);
      const handoff = buildSuperAgentHandoff(toGameCapabilityRef(created.game, displayTitle), {
        prompt: options?.userPrompt ?? buildGameUserPrompt(created.game, locale),
        hiddenInstructions: buildGameHiddenInstructions(
          created.game,
          created.agentInstruction,
          undefined,
          options?.builtInTemplateRemix
            ? { builtInTemplateRemix: true, hasUserPromptText: false, locale }
            : undefined,
        ),
        contextTags: buildGameContextTags(created.game, t, options?.explicitOptionKeys),
        locale,
        newChat: true,
        autoSend: true,
        ...(ready ? { initialArtifact: toGameArtifact(created.game, displayTitle) } : {}),
      });
      chrome.openInSuperAgent({ ...handoff, title: ready ? displayTitle : undefined });
      return 'super_agent';
    }
    setOpenId(created.game.id);
    return 'detail';
  };
  const createError = (error: unknown) => error instanceof TypeError || offline ? 'service_unavailable' as const : 'rejected' as const;
  /** The cloud Agent creates new games itself: send it the brief and the chosen options instead of a game. */
  const briefCloudAgent = (prompt: string, options: Parameters<typeof buildGameContextTags>[0], explicitOptionKeys?: string[]) => {
    if (!cloud || !chrome?.openInSuperAgent) return false;
    setOpenIdState(null);
    chrome.openInSuperAgent({ prompt, contextTags: buildGameContextTags(options, t, explicitOptionKeys), mode: 'game', newChat: true, autoSend: true });
    return true;
  };
  const continueInSuperAgent = (game: GameCard, instruction: string) => {
    if (!chrome?.openInSuperAgent || game.multiplayer) return;
    const displayTitle = getGameTitle(game);
    setOpenIdState(null);
    const handoff = buildSuperAgentHandoff(toGameCapabilityRef(game, displayTitle), {
      prompt: buildGameUserPrompt(game, locale),
      hiddenInstructions: buildGameHiddenInstructions(game, instruction),
      contextTags: buildGameContextTags(game, t),
      locale,
      newChat: true,
      autoSend: true,
    });
    chrome.openInSuperAgent({ ...handoff, title: undefined });
  };
  const editInSuperAgent = (game: GameCard) => {
    if (!chrome?.openInSuperAgent || game.multiplayer) return;
    const displayTitle = getGameTitle(game);
    setOpenIdState(null);
    chrome.openInSuperAgent({
      ...buildSuperAgentHandoff(toGameCapabilityRef(game, displayTitle), {
        locale,
        newChat: true,
        autoSend: false,
        initialArtifact: toGameArtifact(game, displayTitle),
      }),
      prompt: '',
    });
  };
  const accountNotIncluded = !offline && Boolean(upgradePlan(account));
  const guestNeedsSignIn = !offline && Boolean(account && (account.state === 'signed-out' || account.state === 'reauth-required'));
  const openAccount = chrome?.openAccountSettings;
  const openSubscription = useCallback(
    () => (chrome?.openSubscriptionSettings ?? chrome?.openAccountSettings ?? chrome?.openModelSettings)?.(),
    [chrome],
  );
  const openCloudGameSignInModalRef = useRef<((request: CloudGameSignInModalRequest) => void) | null>(null);
  const requestSignIn = useCallback((request: Omit<GameAuthRequest, 'reauth'> & { reauth?: boolean }) => {
    const safeGameId = safeGameAttributionId(request.gameId);
    if (safeGameId) rememberActiveTemplateAttribution({ gameId: safeGameId, hookOrigin: request.hookId });
    if (cloud) { openCloudGameSignInModalRef.current?.({ ...request, safeGameId }); return; }
    setAuthRequest({ ...request, reauth: request.reauth ?? account?.state === 'reauth-required' });
  }, [account?.state, cloud]);
  const handleActionError = useCallback((
    error: unknown,
    options: { action: GameAuthAction; modality?: 'all' | 'video'; gameId?: string; workGameId?: string; onRetry?: () => void | Promise<unknown> },
  ): boolean => {
    const safeGameId = safeGameAttributionId(options.gameId);
    const safeWorkGameId = safeGameAttributionId(options.workGameId);
    if (isAuthRequiredError(error)) {
      requestSignIn({ action: options.action, hookId: 'session_expired_401', reauth: isReauthError(error, account), gameId: safeGameId, workGameId: safeWorkGameId, onSignedIn: options.onRetry });
      return true;
    }
    const gate = detectGameMonetizationGate(error, options.modality ?? 'all');
    if (gate) {
      if (cloud) {
        openEntitlementModal({ mode: 'upgrade', hookId: 'studio_free_gate', attribution: gameStudioAttribution(safeGameId) });
        return true;
      }
      openMonetizationGate({ ...gate, ...(safeGameId ? { gameId: safeGameId } : {}), ...(options.onRetry ? { onRecovered: options.onRetry } : {}) });
      return true;
    }
    return false;
  }, [account, cloud, requestSignIn]);

  const submit = async () => {
    if (!brief || submitting || deferred) return;
    clearActiveTemplateAttribution();
    setSubmitting(true);
    const tracked = { brief: { genre, style, setting, orientation, multiplayer: false, playableAd: adBuild, hasPrompt: Boolean(prompt.trim()) } };
    // Choosing options without typing is enough to start: the composed brief becomes the prompt.
    try {
      const input = { prompt: prompt.trim() || brief, genre, style, setting, multiplayer: false, orientation, playableAd: adBuild };
      const userPrompt = prompt.trim() || t('Create a game');
      const explicitOptionKeys = [...explicitGameOptions.current];
      if (briefCloudAgent(userPrompt, input, explicitOptionKeys)) { setPrompt(''); return; }
      const created = await gameApi.create({ ...input, requestId: firstSendRequestId(createRequest, JSON.stringify(input)) });
      createRequest.current = null;
      reportGameCreate('brief', { game: created.game, handoff: started(created, { userPrompt, explicitOptionKeys }) }, tracked); setPrompt('');
    }
    catch (error) {
      reportGameCreate('brief', { error: createError(error) }, tracked);
      if (!handleActionError(error, { action: 'create', modality: 'all', onRetry: () => submit() })) {
        notifyCreateFailure(error);
      }
    }
    finally { setSubmitting(false); }
  };
  const remix = async (game: GameCard) => {
    if (remixPending.current || game.multiplayer || isExternalEmbedRemixBlocked(game.id)) return;
    if (deferred) { notify(t('Game Studio is coming in Phase 2.'), 'info'); return; } if (requireGameRemixSignIn(cloud, guestNeedsSignIn, () => requestSignIn({ action: 'remix', hookId: 'template_use', gameId: game.id, onSignedIn: () => remix(game) }))) return;
    // Community games are not copied: a new original game is briefed from their genre, style and description.
    if (game.external && briefCloudAgent(communityRemixPrompt(game), { ...game, multiplayer: false })) return;
    remixPending.current = true;
    try {
      if (remixIntent.current?.game.id !== game.id || remixIntent.current.game.templatePublicationId !== game.templatePublicationId) {
        remixIntent.current = gameRemixIntent(game);
      }
      const created = game.external
        ? await gameApi.create({ prompt: communityRemixPrompt(game), genre: game.genre, style: game.style, setting: game.setting, multiplayer: false, orientation: game.orientation ?? 'landscape', requestId: firstSendRequestId(createRequest, JSON.stringify(['remix', game.id])) })
        : await remixIntent.current.copy();
      const builtInTemplateRemix = isReadyBuiltInTemplate(game);
      reportGameCreate('remix', { game: created.game, handoff: started(created, { builtInTemplateRemix, openCopy: Boolean(game.templatePublicationId) }) }, { source: game });
      remixIntent.current = null;
      if (game.external) createRequest.current = null;
    }
    catch (error) {
      reportGameCreate('remix', { error: createError(error) }, { source: game });
      if (!handleActionError(error, { action: 'remix', modality: 'all', gameId: attributedGameIdFor(game), workGameId: game.id, onRetry: () => remix(game) })) {
        notifyCreateFailure(error);
      }
    }
    finally { remixPending.current = false; }
  };
  const gameFeed = useGameFeedController({ enabled: !deferred, currentGameId: openId });
  const open = (game: GameCard, area: 'game_market' | 'game_sidebar' = 'game_market', position?: number) => {
    reportGameClick(area, 'open_game', game, position === undefined ? {} : { position });
    gameFeed.syncExternalGame(game);
    // Sites that refuse to be embedded open in a new window; everything else plays in the project view.
    setOpenId(game.id, game);
  };
  const openSurpriseGame = async () => {
    const picked = await gameFeed.pickSurpriseGame(openId);
    if (!picked) return;
    reportGameClick('game_market', 'surprise_me', picked);
    setOpenId(picked.id, picked);
  };

  const externalPlayableGames = useExternalPlayableGames(true);
  const applySearchQuery = (next: string) => {
    setQuery(next);
    if (!searchComposingRef.current) setSearchQuery(next);
  };
  const commitSearchQuery = (next: string) => {
    searchComposingRef.current = false;
    setSearchComposing(false);
    setQuery(next);
    setSearchQuery(next);
  };
  const createFromSearchQuery = (needle: string) => {
    const draftPrompt = buildGameSearchCreatePrompt(needle, locale);
    if (!draftPrompt) return;
    setPrompt(draftPrompt);
    hero.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => input.current?.focus(), 180);
  };

  // Popular games from social media lead the market, followed by the built-in templates and the user's games.
  // In cloud mode the viewer fields (reaction/favorite) only ever come from the account-scoped interaction
  // response; catalogue cards are neutralized until that hydration completes.
  const all = useMemo(() => {
    const merged = [...communityGames, ...games];
    if (!isCloudMode) return merged;
    return applyCloudInteractionPatches(merged, cloudInteractions);
  }, [cloudInteractions, games, isCloudMode]);
  const publishedAll = useMemo(() => all.filter(game => game.source !== 'mine' && game.status === 'published'), [all]);
  const catalogGame = all.find(game => game.id === openId) ?? externalPlayableGames.find(game => game.id === openId);
  // A pinned template card keeps the publication it was opened with, so a version-pinned copy is not
  // replaced by the plain catalogue card for the same id. In cloud mode it still flows through the
  // neutralized viewer overlay so account switches and interaction patches stay authoritative.
  const rawOpened = trialCard && trialCard.id === openId && trialCard.templatePublicationId !== catalogGame?.templatePublicationId
    ? trialCard : catalogGame ?? null;
  const opened = rawOpened && isCloudMode && rawOpened === trialCard
    ? applyCloudInteractionPatches([rawOpened], cloudInteractions)[0]!
    : rawOpened;
  const openedId = opened?.id, openedSource = opened?.source, openedRemixOf = opened?.remixOf;
  const { openCloudGameSignInModal } = usePendingGameRemix({
    cloud, deferred, guestNeedsSignIn, signedIn: account?.state === 'signed-in',
    opened, all, externalPlayableGames, studioMountedRef, remix,
  });
  openCloudGameSignInModalRef.current = openCloudGameSignInModal;
  useEffect(() => { syncOpenedGameAttribution(openedId, openedSource, openedRemixOf); }, [openedId, openedSource, openedRemixOf]);
  useEffect(() => {
    if (
      rawOpened?.templatePublicationId &&
      (trialCard?.id !== rawOpened.id || trialCard?.templatePublicationId !== rawOpened.templatePublicationId)
    ) {
      setTrialCard(rawOpened);
    }
  }, [rawOpened, trialCard]);
  const fanned = orderGameGalleryDefault(publishedAll.filter(game => Boolean(coverUrl(game))), locale).slice(0, 5);
  const searchOutcome = useMemo(() => {
    const needle = searchQuery.trim();
    // Explore lists templates and community games only; games made here live in Assets → Games.
    const byCategory = publishedAll.filter(game =>
      category === 'all'
        || (category === 'portrait' ? game.orientation === 'portrait'
          : category === 'top-earning' ? isTopEarningGame(game)
          : galleryGenreId(game) === category),
    );
    const result = searchGamesWithFallback(byCategory, publishedAll, needle, {
      locale,
      t,
      isFilteredCategory: category !== 'all',
    });
    const orderedMatches = sort === 'plays'
      ? [...result.matches].sort((a, b) => b.plays - a.plays)
      : sort === 'newest'
        ? gamesByDate(result.matches, 'createdAt')
        : needle ? [...result.matches] : orderGameGalleryDefault(result.matches, locale);
    return {
      matches: orderedMatches,
      fallbackKind: result.fallbackKind,
      fallbackGames: result.fallbackGames,
    };
  }, [publishedAll, category, searchQuery, sort, t, locale]);
  const visible = searchOutcome.matches;
  const popularSearchTopics = useMemo(() => popularGameSearchTopics(locale), [locale]);
  // The user's own games, newest first, live in the side list like projects in the Motion editor.
  const mine = useMemo(() => gamesByDate(games.filter(game => game.source === 'mine'), 'updatedAt'), [games]);
  const lastSearchKey = useRef('');
  const searchTimerRef = useRef<number | null>(null);
  const clearSearchTimer = () => {
    if (searchTimerRef.current !== null) {
      window.clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }
  };
  const flushSettledSearch = () => {
    if (searchComposingRef.current) return;
    const trimmed = searchQuery.trim();
    if (!isReportableGameSearchQuery(trimmed)) return;
    const key = `${trimmed}\0${category}\0${visible.length}`;
    if (key === lastSearchKey.current) return;
    clearSearchTimer();
    lastSearchKey.current = key;
    reportGameSearch(newTrackingId(), trimmed, visible.length, category);
  };
  useEffect(() => {
    if (searchComposing) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      lastSearchKey.current = '';
      return;
    }
    if (!isReportableGameSearchQuery(trimmed)) return;
    const key = `${trimmed}\0${category}\0${visible.length}`;
    if (key === lastSearchKey.current) return;
    searchTimerRef.current = window.setTimeout(() => {
      searchTimerRef.current = null;
      lastSearchKey.current = key;
      reportGameSearch(newTrackingId(), trimmed, visible.length, category);
    }, GAME_SEARCH_SETTLE_MS);
    return clearSearchTimer;
  }, [searchQuery, searchComposing, category, visible.length]);
  const browsing = category === 'all' && !searchQuery.trim();
  const rows = [
    ...(browsing ? [
      { id: 'featured', title: t('Templates'), icon: 'gamepad-line', games: visible },
    ] : [{
      id: 'all',
      title: category === 'all' ? t('All games') : category === 'portrait' ? t('Portrait games') : category === 'top-earning' ? t('Top earning') : t('{genre} games', { genre: gameTagLabel(gameTag('genre-' + category)!, locale) }),
      icon: category === 'top-earning' ? 'sparkling-fill' : 'gamepad-line',
      games: visible,
    }]),
  ];

  const pickOrientation = (id: 'landscape' | 'portrait') => {
    explicitGameOptions.current.add('gameOrientation');
    if (id === orientation) return;
    reportGameClick('game_composer', 'game_option', null, { game_option_kind: 'orientation', selected: true, ...optionFilter(id) });
    explicitGameOptions.current.delete('gamePlayableAd');
    if (id === 'portrait') setPlayableAd(true);
    setOrientation(id);
  };

  const options: { id: string; label: string; cover?: string | null; selected: boolean; pick: () => void }[] = menu === 'genre'
    ? gameGenres.map(id => ({ id, label: t(genreLabels[id]), cover: genreCovers[id], selected: genre === id, pick: () => { explicitGameOptions.current.add('gameGenre'); setGenre(genre === id ? null : id); } }))
    : menu === 'style' ? gameStyles.map(id => ({ id, label: t(styleLabels[id]), cover: styleCovers[id], selected: style === id, pick: () => { explicitGameOptions.current.add('gameStyle'); setStyle(style === id ? null : id); setMenu('genre'); } }))
    : gameSettings.map(id => ({ id, label: t(settingLabels[id]), cover: settingCovers[id], selected: setting === id, pick: () => { explicitGameOptions.current.add('gameSetting'); setSetting(setting === id ? null : id); setMenu('genre'); } }));

  const openGameRef = useRef(open);
  openGameRef.current = open;
  const handleOpenGameTile = useCallback((game: GameCard) => openGameRef.current(game), []);
  const renderGameTile = useCallback(
    (game: GameCard, coverAspectRatio: number, preview: ReactNode) => (
      <GameTile
        key={game.id}
        game={game}
        coverAspectRatio={coverAspectRatio}
        preview={preview}
        locale={locale}
        showSharePlayStats={sharePlayStatsEnabled}
        onOpen={handleOpenGameTile}
      />
    ),
    [handleOpenGameTile, locale, sharePlayStatsEnabled],
  );


  // The same composer renders inline at the top of the page and, once that scrolls away, docked at the bottom.
  const renderComposer = (mode: 'hero' | 'dock') =>
    <div className="om-game-composer" data-mode={mode} onFocus={() => mode === 'dock' && setFocused(true)} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}>
        {mode === 'dock' && <Button size="xs" variant="ghost" className="motion-icon-button om-game-dock-toggle" aria-expanded={expanded} aria-label={expanded ? t('Collapse') : t('Expand')}
          onClick={() => { setToggled(!expanded); if (expanded) { setFocused(false); setMenu('genre'); input.current?.blur(); } }} icon={(expanded ? <RiArrowDownSLine size={18} /> : <RiArrowUpSLine size={18} />)} />}
        <div className="om-game-options" role="group" aria-label={menu === 'genre' ? t('Genre') : menu === 'style' ? t('Style') : t('Setting')} data-menu={menu} data-collapsed={mode === 'dock' && !expanded}>
          {options.map(option => <Button key={option.id} variant="plain" className="om-game-option" aria-pressed={option.selected} onClick={() => { reportGameClick('game_composer', 'game_option', null, { game_option_kind: menu, selected: !option.selected, ...optionFilter(option.id) }); option.pick(); }}>
            {option.cover !== undefined && <span className="om-game-option-art">{option.cover && <img src={option.cover} alt="" />}</span>}
            <span>{option.label}</span>
          </Button>)}
        </div>
        <div className="om-game-input">
          <textarea ref={mode === 'hero' ? input : undefined} rows={3} maxLength={600} value={prompt} placeholder={t(genrePlaceholders[genre ?? 'none'])} aria-label={t('Describe your game')}
            onChange={event => setPrompt(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (brief && !submitting) reportGameClick('game_composer', 'submit_game'); void submit(); } }} />
          <div className="om-game-input-bar">
            {genre && <span className="om-game-chip" data-active="true"><span className="om-game-chip-art">{genreCovers[genre] && <img src={genreCovers[genre]!} alt="" />}</span>{t(genreLabels[genre])}
              <Button variant="plain" className="om-game-chip-clear" aria-label={t('Remove genre')} onClick={() => setGenre(null)}><RiCloseLine size={14} /></Button></span>}
            <Button variant="plain" className="om-game-chip" aria-expanded={menu === 'style'} data-active={Boolean(style)} onClick={() => { setToggled(null); setMenu(menu === 'style' ? 'genre' : 'style'); }}>
              <RiBrushLine size={15} />{style ? t(styleLabels[style]) : t('Style')}</Button>
            <Button variant="plain" className="om-game-chip" aria-expanded={menu === 'setting'} data-active={Boolean(setting)} onClick={() => { setToggled(null); setMenu(menu === 'setting' ? 'genre' : 'setting'); }}>
              <RiLandscapeLine size={15} />{setting ? t(settingLabels[setting]) : t('Setting')}</Button>
            <span className="om-game-ratio" role="radiogroup" aria-label={t('Aspect ratio')}>
              {(['landscape', 'portrait'] as const).map(id => <Button key={id} variant="plain" role="radio" className="om-game-ratio-option" aria-checked={orientation === id} onClick={() => pickOrientation(id)}>
                {id === 'portrait' ? <RiSmartphoneLine size={15} /> : <RiComputerLine size={15} />}{t(id === 'portrait' ? 'Portrait' : 'Landscape')}</Button>)}
            </span>
            {orientation === 'portrait' && <Checkbox className="om-game-switch" role="switch" checked={playableAd} onChange={event => { reportGameClick('game_composer', 'game_option', null, { game_option_kind: 'playable_ad', selected: event.target.checked }); explicitGameOptions.current.add('gamePlayableAd'); setPlayableAd(event.target.checked); }}>{t('Playable ad')}</Checkbox>}
            <Button size="xs" variant="ghost" className="om-game-send" aria-label={t('Start building')} disabled={!brief || submitting} onClick={() => { reportGameClick('game_composer', 'submit_game'); void submit(); }}
              icon={(submitting ? <RiLoader4Line size={18} /> : <RiArrowUpLine size={18} />)} />
          </div>
        </div>
        {mode === 'hero' && !opened && accountNotIncluded && (
          <StudioFreeGateCard
            pageName="creative_studio"
            studioId="game"
            modality="all"
            testId="game-studio-free-gate"
            iconSize={18}
            onManageSubscription={openSubscription}
          />
        )}
        {mode === 'hero' && !opened && guestNeedsSignIn && (
          <GameGuestGateCard
            testId="game-studio-signin-gate"
            onSignIn={() => requestSignIn({ action: 'assets', hookId: 'studio_generate' })}
          />
        )}
      </div>;

  return <div className="om-game-studio">
    <SectionErrorBoundary section="game-sidebar" resetKey={openId}><GameSidebar games={mine} openId={openId} onOpen={game => open(game, 'game_sidebar')} /></SectionErrorBoundary>
    <div className="om-game-main">
    <div ref={root} className="om-game-scroll">
    <div className="om-game-page">
      <section className="om-game-showcase" aria-label={t('Game Studio')}>
        {/* The five most popular games fan out above the headline; each opens its detail page. */}
        <div className="om-game-fan">{fanned.map((game, index) => <Button key={game.id} variant="plain" className="om-game-fan-card" data-slot={index} aria-label={t('Play {title}', { title: game.title })} onClick={() => open(game, 'game_market', index)}>
          {coverUrl(game) && <img src={coverUrl(game)!} alt="" />}<span className="om-game-fan-label">{t(genreLabels[game.genre])}</span>
        </Button>)}</div>
        <h1 className="om-game-headline">{t('Create your own game in minutes')}</h1>
      </section>
      <section ref={hero} className="om-game-hero" aria-label={t('Describe your game')}>
        {deferred ? <div className="om-empty" role="status" data-deferred-p2="true">
          <p className="om-subtitle">{t('Game Studio is coming in Phase 2.')}</p>
          <p className="om-muted">{t('Game Studio requires local game runtime tools and is scheduled for Phase 2 in OpenMotion Cloud.')}</p>
        </div> : renderComposer('hero')}
      </section>
      <section className="om-game-market" aria-label={t('Game market')}>
        <h2 className="om-title om-game-explore-title">{t('Explore templates')}</h2>
        <div ref={filtersSentinel} className="om-game-filters-sentinel" aria-hidden="true" />
        <div className="om-game-filters" data-stuck={filtersStuck ? 'true' : undefined}>
          <div className="om-game-genres" role="tablist" aria-label={t('Category')}>
            <Button variant="plain" role="tab" className="om-game-genre-chip" aria-selected={category === 'all'} onClick={() => { if (category !== 'all') reportGameClick('game_market', 'category_select', null, optionFilter('all')); setCategory('all'); }}>
              <RiLayoutGridLine size={15} />{t('All')}</Button>
            <Button variant="plain" role="tab" className="om-game-genre-chip om-game-genre-chip--featured" aria-selected={category === 'top-earning'} onClick={() => { if (category !== 'top-earning') reportGameClick('game_market', 'category_select', null, optionFilter('top-earning')); setCategory('top-earning'); }}>
              <RiSparklingFill size={15} />{t('Top earning')}</Button>
            {galleryGenres.map(({ id, tag }) => {
              const cover = genreCovers[id as GameGenre];
              return <Button key={id} variant="plain" role="tab" className="om-game-genre-chip" aria-selected={category === id} onClick={() => { if (category !== id) reportGameClick('game_market', 'category_select', null, optionFilter(id)); setCategory(id); }}>
              {cover && <img src={cover} alt="" />}{gameTagLabel(tag, locale)}</Button>;
            })}
            <Button variant="plain" role="tab" className="om-game-genre-chip" aria-selected={category === 'portrait'} onClick={() => { if (category !== 'portrait') reportGameClick('game_market', 'category_select', null, optionFilter('portrait')); setCategory('portrait'); }}><RiSmartphoneLine size={15} />{t('Portrait')}</Button>
          </div>
          <span className="om-game-selects">
            <StageFilterSearch pinned={filtersStuck} label={t('Search games')} value={query} onClear={() => commitSearchQuery('')}>
              <Input
                size="default"
                className="om-game-search"
                prefix={<RiSearchLine size={15} className="text-text-muted" />}
                suffix={query ? (
                  <Button
                    variant="plain"
                    className="om-game-search-clear"
                    aria-label={t('Clear')}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => commitSearchQuery('')}
                  >
                    <RiCloseLine size={12} />
                  </Button>
                ) : undefined}
                value={query}
                placeholder={t('Search')}
                aria-label={t('Search games')}
                onFocus={() => reportGameClick('game_market', 'search_focus')}
                onBlur={event => {
                  const nextFocus = event.relatedTarget as Element | null;
                  if (nextFocus?.closest('.om-game-search-clear')) return;
                  flushSettledSearch();
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing && !searchComposingRef.current) {
                    flushSettledSearch();
                  }
                }}
                onCompositionStart={() => { searchComposingRef.current = true; setSearchComposing(true); }}
                onCompositionEnd={event => commitSearchQuery(event.currentTarget.value)}
                onChange={event => applySearchQuery(event.target.value)}
              />
            </StageFilterSearch>
            <label className="om-field"><RiSortDesc size={15} /><select value={sort} aria-label={t('Sort')} onChange={event => { reportGameClick('game_market', 'sort_option', null, optionFilter(event.target.value)); setSort(event.target.value as Sort); }}>
              <option value="relevance">{t('Relevance')}</option><option value="plays">{t('Most played')}</option><option value="newest">{t('Newest')}</option></select></label>
            <Button variant="plain" type="button" className="om-game-surprise-btn" onClick={openSurpriseGame}>
              <RiSparklingFill size={14} />
              <span>{t('Surprise me', undefined, 'game')}</span>
            </Button>
          </span>
        </div>
        {offline && <Alert variant="neutral" compact className="om-game-note w-full">{t('Showing the built-in games. Your games appear once the local game service is running.')}</Alert>}
        {rows.filter(row => row.games.length || row.id === 'all').map(row => <section key={row.id} className="om-game-row" aria-label={row.title}>
          {row.id !== 'featured' && <header><h2 className="om-subtitle"><RemixIcon name={row.icon} size={16} />{row.title}</h2></header>}
          <SectionErrorBoundary section="game-grid" resetKey={category}>
            {row.games.length ? <GameMasonry trialPlayer="studio" games={row.games} active={!opened} minColumn={280} render={renderGameTile} />
              : searchQuery.trim() ? (
                <div className="om-game-search-recovery" data-fallback-kind={searchOutcome.fallbackKind}>
                  <GameSearchRecovery fallbackKind={searchOutcome.fallbackKind} query={searchQuery} topics={popularSearchTopics} showAllCategories={category !== 'all'} onCreateWithAi={() => createFromSearchQuery(searchQuery.trim())} onShowAllCategories={() => setCategory('all')} onClear={() => commitSearchQuery('')} onPickTopic={topic => { setCategory('all'); commitSearchQuery(topic); }} />
                  {searchOutcome.fallbackGames.length > 0 && <GameMasonry trialPlayer="studio" games={searchOutcome.fallbackGames} active={!opened} minColumn={280} render={renderGameTile} />}
                </div>
              ) : <div className="om-discovery-empty"><span>{t('No games match these filters.')}</span></div>}
          </SectionErrorBoundary>
        </section>)}
      </section>
    </div>

    </div>
    {/* Kept mounted so it can slide in and out; inert while the inline composer is on screen. */}
    {!deferred && <div className="om-game-dock" data-visible={!heroVisible} data-expanded={expanded} inert={heroVisible || undefined} aria-hidden={heroVisible || undefined}>{renderComposer('dock')}</div>}
    </div>

    {/* The detail page covers the whole window, so it renders outside the workspace frame that clips fixed layers. */}
    {opened && createPortal(
      <GameProject
        key={opened.id}
        game={opened}
        interactionEpoch={accountEpoch}
        getAccountEpoch={() => accountEpochRef.current}
        offline={offline || deferred}
        accountNotIncluded={accountNotIncluded}
        guestNeedsSignIn={guestNeedsSignIn}
        onClose={() => setOpenId(null)}
        onRemix={(area = 'game_detail') => { reportGameClick(area, 'remix_game', opened); void remix(opened); }}
        onChange={card => { update(card); gameFeed.updateGameRecord(card); }}
        onInteractionPatch={(id, field, patch, epochAtStart, reactionToken) => {
          if (applyInteraction(id, field, patch, epochAtStart, reactionToken)) {
            const base = all.find(item => item.id === id) ?? (opened.id === id ? opened : null);
            if (base) gameFeed.updateGameRecord(mergeGameInteraction(base, patch));
          }
        }}
        reactionOrder={reactionOrder}
        onTrailerChange={next => patchCardFields(opened.id, { trailer: next })}
        onOpenMcp={onOpenMcp}
        onOpenAccount={openAccount}
        onManageSubscription={openSubscription}
        onOpenSignIn={(gameId, workGameId) => requestSignIn({ action: 'assets', hookId: 'studio_generate', gameId, workGameId })}
        onActionError={handleActionError}
        onContinueInSuperAgent={chrome?.openInSuperAgent ? (instruction => { reportGameClick('game_handoff', 'continue_in_agent', opened); continueInSuperAgent(opened, instruction); }) : undefined}
        onEditInSuperAgent={chrome?.openInSuperAgent ? (() => { reportGameClick('game_detail', 'edit_in_agent', opened); editInSuperAgent(opened); }) : undefined}
        feedPreviousGame={gameFeed.previousGame}
        feedCanGoPrevious={gameFeed.canGoPrevious}
        libraryCount={publishedAll.length}
        feedDirection={gameFeed.transitionDirection}
        feedCycled={gameFeed.cycledNotice}
        onFeedNext={async () => {
          await gameFeed.preparePool();
          const next = gameFeed.goNext();
          if (next) setOpenId(next.id, next);
        }}
        onFeedPrevious={async () => {
          await gameFeed.preparePool();
          const previous = gameFeed.goPrevious();
          if (previous) setOpenId(previous.id, previous);
        }}
        notify={notify}
      />,
      document.body,
    )}
    {authRequest && (
      <GameAuthModal
        request={authRequest}
        accountSignIn={accountSignIn}
        onClose={() => setAuthRequest(null)}
        onOpenAccount={openAccount}
      />
    )}
    <StudioToastViewport toasts={toast.toasts} dismissToast={toast.dismissToast} />
  </div>;
}

/** A game's own translation of a text field, falling back to the English original. */
const localized = (game: GameCard, field: 'description' | 'controls', locale: string) => game.i18n?.[locale]?.[field] ?? game[field];

/** Drafts started from options alone carry the composed English brief as their title; show the picked options instead. */
import { useGameTitle } from './useGameTitle';
import { RiAddLine, RiArrowDownSLine, RiArrowLeftLine, RiArrowUpLine, RiArrowUpSLine, RiBarChartBoxLine, RiBookmarkFill, RiBookmarkLine, RiBrushLine, RiCheckLine, RiCloseLine, RiCodeSSlashLine, RiComputerLine, RiEditLine, RiErrorWarningLine, RiExternalLinkLine, RiFileCopyLine, RiFilmLine, RiFullscreenLine, RiGamepadLine, RiGroupLine, RiLandscapeLine, RiLayoutGridLine, RiLoader4Line, RiPlayCircleLine, RiPlayFill, RiRefreshLine, RiRobotLine, RiSearchLine, RiShareForwardLine, RiSideBarLine, RiSmartphoneLine, RiSortDesc, RiSparklingFill, RiSparklingLine, RiThumbDownFill, RiThumbDownLine, RiThumbUpFill, RiThumbUpLine, RiUser3Line } from 'open-design-ui/icons';
export { useGameTitle };

/** Canonical editor URL for opening a game's rendered trailer project in Motion. */
export function trailerProjectHref(projectId: string, currentSearch = ''): string {
  return preservePresentation(projectHref(projectId), currentSearch);
}

// One-click trailers are hidden this release; the service and MCP tool stay available.
const trailersEnabled = false;


// A draft waits for the user's Agent until the Agent itself sets building (openmotion_game_set_status).
// Game Studio opens a draft on its Agent handoff rather than playing it, so no remix source is passed here.
const statusLabel = (game: GameCard) => gameStatusBadge(game) ?? undefined;

const GameTile = memo(function GameTile({ game, coverAspectRatio, preview, locale, showSharePlayStats, onOpen }: {
  game: GameCard; coverAspectRatio: number; preview: ReactNode; locale: string; showSharePlayStats: boolean; onOpen: (game: GameCard) => void;
}) {
  const { t } = useI18n();
  const title = useGameTitle()(game);
  // A draft has no cover until the Agent makes one; the genre artwork stands in.
  const cover = coverUrl(game) ?? (game.source === 'mine' ? genreCovers[game.genre] : null);
  const status = statusLabel(game);
  const topEarning = isTopEarningGame(game);
  const label = pending(game) || game.status === 'failed' ? t('Show the Agent instruction for {title}', { title }) : t('Play {title}', { title });
  return <article className="om-game-tile" data-status={game.status} data-orientation={game.orientation ?? 'landscape'} data-game-preview-id={game.source !== 'mine' ? game.id : undefined}>
    <Button variant="plain" className="om-game-tile-cover" style={{ aspectRatio: coverAspectRatio }} onClick={() => onOpen(game)} aria-label={label}>
      {cover ? <img src={cover} alt="" loading="lazy" decoding="async" /> : <span className="om-game-tile-placeholder">{title}</span>}
      {preview}
      {topEarning && !status && !(game.external && !game.external.embeddable) && <span className="om-game-tag-featured"><RiSparklingFill size={12} />{t('Top earning')}</span>}
      {game.orientation === 'portrait' && !game.multiplayer && <span className="om-game-badge"><RiSmartphoneLine size={13} />{t('Portrait')}</span>}
      {status && <span className="om-game-status" data-tone={game.status}>{game.status === 'building' && <RiLoader4Line size={13} />}{t(status)}</span>}
      {game.external && !game.external.embeddable && <span className="om-game-status"><RiExternalLinkLine size={13} />{t('External link')}</span>}
      {game.multiplayer && <span className="om-game-badge"><RiGroupLine size={13} />{t('{count} players', { count: game.maxPlayers })}</span>}
    </Button>
    <div className="om-game-tile-meta">
      <span className="om-game-tile-icon">{cover && <img src={cover} alt="" />}</span>
      <strong>{title}</strong>
      {game.external ? <a className="om-muted" href={game.external.postUrl} target="_blank" rel="noopener noreferrer">{game.external.author}</a>
        : showSharePlayStats && game.source === 'mine' && game.shareStats?.status === 'published' ? (
          <span className="om-muted om-game-tile-live-stats" data-testid="game-tile-live-stats">
            {gameSharePlayCounts(game.shareStats).plays > 0 ? (
              <>
                <RiBarChartBoxLine size={13} />
                <span>
                  {t('{players} players · {plays} plays', {
                    players: gameSharePlayCounts(game.shareStats).uniquePlayers.toLocaleString(locale),
                    plays: gameSharePlayCounts(game.shareStats).plays.toLocaleString(locale),
                  })}
                </span>
              </>
            ) : (
              <>
                <span className="om-web-publish-dot" aria-hidden="true" />
                <span>{t('Live')}</span>
              </>
            )}
          </span>
        )
        : game.plays > 0 && <span className="om-muted"><RiPlayCircleLine size={14} />{formatPlays(game.plays, locale)}</span>}
    </div>
  </article>;
});

/**
 * Project view: details, Agent hand-off and actions on the left; the playable game on the right.
 * Drafts show the Agent's progress and load the game as soon as it is ready.
 */
function GameProject({
  game,
  offline,
  accountNotIncluded,
  guestNeedsSignIn,
  onClose,
  onRemix,
  onChange,
  onInteractionPatch,
  reactionOrder,
  onTrailerChange,
  interactionEpoch,
  getAccountEpoch,
  onOpenMcp,
  onOpenAccount,
  onManageSubscription,
  onOpenSignIn,
  onActionError,
  onContinueInSuperAgent,
  onEditInSuperAgent,
  feedPreviousGame,
  feedCanGoPrevious,
  libraryCount,
  feedDirection,
  feedCycled,
  onFeedNext,
  onFeedPrevious,
  notify,
}: {
  game: GameCard;
  offline: boolean;
  accountNotIncluded: boolean;
  guestNeedsSignIn: boolean;
  onClose: () => void;
  onRemix: (area?: 'game_detail' | 'game_news') => void;
  onChange: (game: GameCard) => void;
  onInteractionPatch: (id: string, field: InteractionWriteField, patch: GameInteractionPatch, epochAtStart: number, reactionToken?: number) => void;
  reactionOrder: GameReactionOrder;
  onTrailerChange: (trailer: GameCard['trailer']) => void;
  interactionEpoch: number;
  getAccountEpoch: () => number;
  onOpenMcp: () => void;
  onOpenAccount?: () => void;
  onManageSubscription: () => void;
  onOpenSignIn: (gameId?: string, workGameId?: string) => void;
  onActionError: (
    error: unknown,
    options: {
      action: GameAuthAction;
      modality?: 'all' | 'video';
      gameId?: string;
      workGameId?: string;
      onRetry?: () => void | Promise<unknown>;
    },
  ) => boolean;
  onContinueInSuperAgent?: (instruction: string) => void;
  onEditInSuperAgent?: () => void;
  feedPreviousGame?: GameCard | null;
  feedCanGoPrevious?: boolean;
  libraryCount?: number;
  feedDirection?: FeedTransitionDirection;
  feedCycled?: boolean;
  onFeedNext?: () => void;
  onFeedPrevious?: () => void;
  notify: (message: string, tone: 'info' | 'error') => void;
}) {
  const { t, locale } = useI18n();
  const cloud = useCloudWebMode();
  const isCloudMode = useCloudDisklessMode();
  const sharePlayStatsEnabled = useCloudFeatureEnabled('sharePlayStats');
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  // Independent per-field write sequences so a favorite click never cancels an in-flight reaction
  // write (or vice versa). Bumped on game switch to drop older responses from prior visits; account
  // switches are guarded synchronously via `getAccountEpoch()` so an immediate post-login replay
  // started before React flushes `interactionEpoch` is never cancelled by a delayed render effect.
  const actSeqRef = useRef<{ reaction: number; favorite: number }>({ reaction: 0, favorite: 0 });
  const latestGameRef = useRef(game);
  latestGameRef.current = game;
  // Interaction answers can outlive an account switch, so every write reports the live epoch it
  // started in and the studio drops any response that describes a previous account.
  const interactionEpochRef = useRef(interactionEpoch);
  interactionEpochRef.current = interactionEpoch;
  const currentAccountEpoch = () => getAccountEpoch();
  useEffect(() => {
    actSeqRef.current.reaction += 1;
    actSeqRef.current.favorite += 1;
  }, [game.id]);
  const [view, setView] = useState<'preview' | 'code' | 'trailer'>('preview');
  const [url, setUrl] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [sharePopoverAutoOpen, setSharePopoverAutoOpen] = useState(false);
  const [shareStatus, setShareStatus] = useState<WebPublishStatusResponse | null>(null);
  const [visibilityBusy, setVisibilityBusy] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null), close = useRef<HTMLButtonElement>(null), stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setShareStatus(null);
  }, [game.id]);
  const liveTriggerPlays = shareStatus?.active?.status === 'published'
    ? (normalizeWebPublishStats(shareStatus.active.stats)?.plays ?? 0)
    : !shareStatus && game.shareStats?.status === 'published'
      ? gameSharePlayCounts(game.shareStats).plays
      : undefined;
  // One play result per opened game: success when the game frame finished loading, failure when no playable page could be resolved.
  // Reloads and the catalogue swapping the built-in copy for the served game are not new plays.
  const playReported = useRef(false);
  const v2LoadRef = useRef<{
    loadId: string;
    workId: string;
    loadScene: 'gallery' | 'studio_preview';
    isOwnerView: boolean;
    startedAt: number;
    settled: boolean;
  } | null>(null);
  const gameTitle = useGameTitle();
  const mine = game.source === 'mine';
  const { account: workspaceAccount } = useAccountSummary({ eager: false, enabled: false });
  const isTeamWorkspace = workspaceAccount?.activeWorkspace?.workspaceType === 'team';
  const isTeamWorkspaceAdmin =
    isTeamWorkspace &&
    (workspaceAccount?.activeWorkspace?.role === 'owner' || workspaceAccount?.activeWorkspace?.role === 'admin');
  const canManageGameShare =
    !mine
    || isTeamWorkspaceAdmin
    || (isTeamWorkspace ? game.isOwner === true : game.isOwner !== false);
  const playable = !pending(game) && game.status !== 'failed';
  const hasCode = playable && !game.external;
  const settleV2Load = useCallback(
    (
      outcome: 'success' | 'failure' | 'cancelled',
      failure?: { code: 'network_error' | 'runtime_error'; category: 'upstream' | 'product' },
    ) => {
      const state = v2LoadRef.current;
      if (!state || state.settled) return;
      state.settled = true;
      trackV2WorkLoadFinished(
        {
          load_id: state.loadId,
          work_id: state.workId,
          load_scene: state.loadScene,
          is_owner_view: state.isOwnerView,
          outcome,
          ...(outcome === 'failure' && failure
            ? { failure_code: failure.code, failure_category: failure.category }
            : {}),
          duration_ms: Math.max(0, Date.now() - state.startedAt),
        },
        { studio: 'game', workType: 'game', traceId: state.loadId },
      );
    },
    [],
  );
  useEffect(() => {
    if (!playable) {
      v2LoadRef.current = null;
      return;
    }
    const state = {
      loadId: generateRandomUuid(),
      workId: game.id,
      loadScene: (mine ? 'studio_preview' : 'gallery') as 'gallery' | 'studio_preview',
      isOwnerView: mine,
      startedAt: Date.now(),
      settled: false,
    };
    v2LoadRef.current = state;
    return () => {
      if (!state.settled) {
        state.settled = true;
        trackV2WorkLoadFinished(
          {
            load_id: state.loadId,
            work_id: state.workId,
            load_scene: state.loadScene,
            is_owner_view: state.isOwnerView,
            outcome: 'cancelled',
            duration_ms: Math.max(0, Date.now() - state.startedAt),
          },
          { studio: 'game', workType: 'game', traceId: state.loadId },
        );
      }
      if (v2LoadRef.current === state) {
        v2LoadRef.current = null;
      }
    };
  }, [game.id, mine, playable, reload]);
  // Trailer: record gameplay headlessly, compose an OpenMotion video and render it (runs in the local service).
  const trailer = game.trailer;
  const trailerBusy = trailer && ['recording', 'composing', 'rendering'].includes(trailer.status);
  const trailerStep = trailer ? trailerStepLabel(trailer) : null;
  const trailerReady = trailersEnabled && trailer?.status === 'ready' && Boolean(trailer.videoUrl);
  const canTrailer = trailersEnabled && playable && !game.external && !offline;
  const status = statusLabel(game);
  useEffect(() => {
    if (!playable) return;
    if (game.external?.embeddable) {
      warmExternalGameOrigins(game.external.url, { includeGameSubdomain: true });
      return;
    }
    if (!game.external) {
      const previewOrigin = isolatedPreviewOrigin();
      if (previewOrigin && /^https?:\/\//i.test(previewOrigin)) {
        preconnect(previewOrigin);
      }
    }
  }, [game.external, playable]);
  useEffect(() => {
    if (!playable) { setUrl(null); return; }
    let revoked: string | null = null, cancelled = false;
    // Multiplayer games join a room straight away: the preview supplies one, so nobody types a room code.
    const withRoom = (value: string) => {
      if (!game.multiplayer || value.startsWith('blob:') || game.external) return value;
      const target = new URL(value, location.href); if (!target.searchParams.has('room')) target.searchParams.set('room', 'play-' + Math.random().toString(36).slice(2, 8));
      return target.pathname + target.search;
    };
    void playableUrl(game).then(withRoom).then(next => { if (cancelled) { if (next.startsWith('blob:')) URL.revokeObjectURL(next); return; } if (next.startsWith('blob:')) revoked = next; setUrl(next); })
      .catch(() => { if (cancelled) return; settleV2Load('failure', { code: 'network_error', category: 'upstream' }); if (!playReported.current) { playReported.current = true; reportGameAction('play', 'failure', game); } notify(t('This game could not be loaded.'), 'error'); });
    return () => { cancelled = true; if (revoked) URL.revokeObjectURL(revoked); };
    // playUrl changes from the built-in copy to the served game once the catalogue loads; follow it so ./assets resolve.
  }, [game.id, game.playUrl, game.templatePublicationId, playable, reload]);
  useEffect(() => {
    // Cloud counts plays for community cards too, because the cloud route owns their `community-*` ids; the local
    // service only serves its own games, so embedded third-party cards stay out of the local play counter.
    if (playable && (!offline || isCloudMode) && recordsGamePlay(game, isCloudMode)) {
      const targetId = game.id;
      const epochAtStart = interactionEpochRef.current;
      void gameApi.play(targetId, game.source).then(next => {
        if (latestGameRef.current.id === targetId) {
          onInteractionPatch(targetId, 'play', pickPlayPatch(next), epochAtStart);
        }
      }).catch(() => {});
    }
  }, [game.id, game.source, isCloudMode, offline, playable]);
  // Re-read the source on every reload too, so the Code tab never stays on "Loading game…" after Reload.
  useEffect(() => {
    if (view !== 'code' || !playable || source !== null) return;
    let live = true;
    void gameSource(game).then(text => { if (live) setSource(text); }).catch(() => { if (live) setSource(''); });
    return () => { live = false; };
  }, [view, playable, source, reload]);
  useEffect(() => {
    if (!trailerBusy) return;
    // A trailer job is a non-interaction update: it replaces only the `trailer` field of the latest card and
    // never touches the cloud viewer overlay, which this closure cannot speak for.
    const timer = setInterval(() => { void gameApi.trailer(game.id).then(next => onTrailerChange(next)).catch(() => {}); }, 3000);
    return () => clearInterval(timer);
  }, [game.id, trailerBusy]);
  const startTrailer = async (regenerate = false) => {
    reportGameClick('game_detail', regenerate ? 'regenerate_trailer' : 'create_trailer', game);
    try {
      const next = await gameApi.startTrailer(game.id);
      reportGameAction(regenerate ? 'regenerate_trailer' : 'start_trailer', 'success', game);
      onTrailerChange(next);
      notify(t('Making the trailer. It takes a few minutes; you can keep playing.'), 'info');
    }
    catch (error) {
      reportGameAction(regenerate ? 'regenerate_trailer' : 'start_trailer', 'failure', game);
      if (!onActionError(error, { action: 'trailer', modality: 'video', gameId: attributedGameIdFor(game), workGameId: game.id, onRetry: () => startTrailer(regenerate) })) {
        notify(t('The trailer could not be started: {reason}', { reason: (error as Error).message }), 'error');
      }
    }
  };
  const openTrailerProject = () => {
    if (!trailer?.projectId) return;
    reportGameClick('game_detail', 'open_trailer_project', game);
    reportGameAction('open_trailer_project', 'success', game);
    window.location.assign(publicUrl(trailerProjectHref(trailer.projectId, location.search)));
  };
  useEffect(() => { reportGameDetailShown(game); }, [game.id]);
  useEffect(() => {
    close.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape'
        && !event.defaultPrevented
        && document.activeElement !== frame.current
        && !(document.activeElement instanceof Element && document.activeElement.closest('.om-web-publish-popover, .om-mg-popup'))
      ) {
        onClose();
      }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  const act = (
    field: 'reaction' | 'favorite',
    action: 'favorite' | 'unfavorite' | 'like' | 'dislike' | 'clear_reaction',
    request: () => Promise<GameCard | GameInteractionSummary>,
    resumeIntent:
      | { readonly action: 'game_favorite'; readonly favoriteValue: boolean }
      | { readonly action: 'game_reaction'; readonly reactionValue: -1 | 0 | 1 },
  ) => {
    if (offline && !isCloudMode) { reportGameAction(action, 'unavailable', game); notify(t('Start the local game service to save reactions.'), 'info'); return; }
    const targetId = game.id;
    const targetSource = game.source;
    const canUseSignInModal = isCloudMode && canPromptGameInteractionSignIn();
    const promptSignInAndReplay = () =>
      openGameInteractionSignIn({
        action: resumeIntent.action,
        gameId: targetId,
        gameSource: targetSource,
        ...(resumeIntent.action === 'game_favorite'
          ? { favoriteValue: resumeIntent.favoriteValue }
          : { reactionValue: resumeIntent.reactionValue }),
        onAuthSuccess: async () => {
          if (!mountedRef.current || latestGameRef.current.id !== targetId) return;
          // Capture the live account epoch synchronously BEFORE awaiting the write so a
          // concurrent account switch, sibling click, or unmount drops stale writes cleanly.
          const resumeEpoch = currentAccountEpoch();
          const resumeSeq = ++actSeqRef.current[field];
          const resumeReactionToken = field === 'reaction' ? reactionOrder.begin(targetId) : undefined;
          try {
            const next = await request();
            if (!mountedRef.current || currentAccountEpoch() !== resumeEpoch) return;
            const supersededReaction =
              resumeReactionToken !== undefined && reactionOrder.current(targetId) !== resumeReactionToken;
            if (supersededReaction && resumeReactionToken !== undefined) {
              reactionOrder.onSupersededResult?.(targetId, resumeReactionToken);
              return;
            }
            if (actSeqRef.current[field] !== resumeSeq || latestGameRef.current.id !== targetId) {
              return;
            }
            const patch = field === 'reaction' ? pickReactionPatch(next) : pickFavoritePatch(next);
            reportGameAction(action, 'success', mergeGameInteraction(latestGameRef.current, patch));
            onInteractionPatch(targetId, field, patch, resumeEpoch, resumeReactionToken);
          } catch {
            if (
              !mountedRef.current ||
              currentAccountEpoch() !== resumeEpoch ||
              actSeqRef.current[field] !== resumeSeq ||
              latestGameRef.current.id !== targetId ||
              (resumeReactionToken !== undefined && reactionOrder.current(targetId) !== resumeReactionToken)
            ) {
              return;
            }
            reportGameAction(action, 'failure', latestGameRef.current);
            if (resumeReactionToken !== undefined) {
              reactionOrder.onFailure?.(targetId, resumeReactionToken);
            }
            notify(t('Could not save reaction. Please try again.'), 'error');
          }
        },
      });

    if (canUseSignInModal && isConfirmedCloudGuest()) {
      if (promptSignInAndReplay()) return;
    }

    const seq = ++actSeqRef.current[field];
    const epochAtStart = currentAccountEpoch();
    const reactionToken = field === 'reaction' ? reactionOrder.begin(targetId) : undefined;
    void request().then(next => {
      if (!mountedRef.current || currentAccountEpoch() !== epochAtStart) return;
      const supersededReaction =
        reactionToken !== undefined && reactionOrder.current(targetId) !== reactionToken;
      if (supersededReaction && reactionToken !== undefined) {
        reactionOrder.onSupersededResult?.(targetId, reactionToken);
        return;
      }
      if (actSeqRef.current[field] !== seq || latestGameRef.current.id !== targetId) {
        return;
      }
      const patch = field === 'reaction' ? pickReactionPatch(next) : pickFavoritePatch(next);
      reportGameAction(action, 'success', mergeGameInteraction(latestGameRef.current, patch));
      onInteractionPatch(targetId, field, patch, epochAtStart, reactionToken);
    }).catch((error: unknown) => {
      if (
        !mountedRef.current ||
        currentAccountEpoch() !== epochAtStart ||
        actSeqRef.current[field] !== seq ||
        latestGameRef.current.id !== targetId ||
        (reactionToken !== undefined && reactionOrder.current(targetId) !== reactionToken)
      ) {
        return;
      }
      reportGameAction(action, 'failure', latestGameRef.current);
      if (reactionToken !== undefined) {
        reactionOrder.onFailure?.(targetId, reactionToken);
      }
      const status = error && typeof error === 'object' && 'status' in error ? Number((error as { status?: unknown }).status) : 0;
      if (isCloudMode && status === 401) {
        if (canUseSignInModal) markHostedAccountSignedOut();
        if (promptSignInAndReplay()) return;
      }
      // Non-cloud expired sessions and monetization gates open their own recovery surface;
      // in cloud mode when EntitlementModalHost is unmounted (e.g. isolated tests), keep
      // the inline fallback rather than letting onActionError swallow a no-op modal call.
      if (
        !(isCloudMode && status === 401) &&
        onActionError(error, { action: 'reaction', gameId: attributedGameIdFor(game), workGameId: game.id, onRetry: () => act(field, action, request, resumeIntent) })
      ) {
        return;
      }
      notify(
        isCloudMode && status === 401
          ? t('Sign in to save your reaction.')
          : isCloudMode
            ? t('Could not save reaction. Please try again.')
            : t('Could not save. Try again.'),
        'error',
      );
    });
  };
  // Open cloud publishing for non-external games so users share a public playable URL instead of localhost.
  const openCloudShare = async () => {
    if (game.external) {
      reportGameClick('game_detail', 'copy_game_link', game);
      const externalLink = game.external.url;
      if (!externalLink || isLocalOnly(externalLink)) {
        reportGameAction('copy_link', 'unavailable', game);
        notify(t('This game has no shareable link yet.'), 'info');
        return;
      }
      try {
        await navigator.clipboard.writeText(externalLink);
        reportGameAction('copy_link', 'success', game);
        notify(t('Game link copied.'), 'info');
      } catch {
        reportGameAction('copy_link', 'failure', game);
        notify(t('Could not copy the link.'), 'error');
      }
      return;
    }
    if (offline) {
      reportGameAction('copy_link', 'unavailable', game);
      notify(t('Start the local game service to publish and share online.'), 'info');
      return;
    }
    setSharePopoverAutoOpen(true);
  };
  const popout = () => { if (url) reportGameClick('game_detail', 'open_external', game); if (url) window.open(url.startsWith('blob:') ? url : new URL(url, location.href).href, '_blank', 'noopener'); };
  // The feed only mutates and reports reaction answers after dropping answers from a previous account
  // epoch; read the live epoch via `currentAccountEpoch()` so an immediate post-login replay commits
  // before React flushes `interactionEpoch`, and forward its shared reaction token.
  const onFeedGameUpdated = (card: GameCard, reactionToken?: number) =>
    onInteractionPatch(card.id, 'reaction', pickReactionPatch(card), currentAccountEpoch(), reactionToken);
  const gameFrameKey = `${game.id}:${reload}:${url ?? ''}`;
  const gameFrameActive = Boolean(playable && view === 'preview' && url && !(game.external && !game.external.embeddable));
  const gameSourceReady = useDeferredIframeSource(frame, gameFrameKey, gameFrameActive);
  const iframeUrl = url && !game.external && !url.startsWith('blob:')
    ? studioFrameUrl(url)
    : url;
  return <div className="om-game-project" role="dialog" aria-modal="true" aria-label={game.title}>
    <header className="om-game-project-top">
      <Button size="xs" ref={close} variant="ghost" className="motion-icon-button" aria-label={t('All games')} onClick={onClose} icon={<RiArrowLeftLine size={18} />} />
      <h1 className="om-subtitle">{gameTitle(game)}</h1>
      {isTopEarningGame(game) && <span className="om-game-tag-pill"><RiSparklingFill size={13} />{t('Top earning')}</span>}
    </header>
    <aside className="om-game-project-side">
      <div className="om-game-project-body">
        {status && <p className="om-game-status-line" data-tone={game.status}>{game.status === 'building' && <RiLoader4Line size={14} />}{t(status)}</p>}
        {(gameTitle(game) === game.title || game.i18n?.[locale]?.title) && <p>{localized(game, 'description', locale)}</p>}
        {mine && playable && !game.external && !offline && !cloud && sharePlayStatsEnabled && (
          <GameShareStatsCard
            gameId={game.id}
            gameTitle={gameTitle(game)}
            status={shareStatus}
            onStatusChange={setShareStatus}
            onOpenShare={() => setSharePopoverAutoOpen(true)}
            onNotify={(message, tone) => notify(message, tone ?? 'info')}
          />
        )}
        <dl className="om-game-facts">
          <div><dt>{t('Genre')}</dt><dd>{t(genreLabels[game.genre])}</dd></div>
          {game.style && <div><dt>{t('Style')}</dt><dd>{t(styleLabels[game.style])}</dd></div>}
          {game.setting && <div><dt>{t('Setting')}</dt><dd>{t(settingLabels[game.setting])}</dd></div>}
          <div><dt>{t('Players')}</dt><dd>{game.multiplayer ? t('{count} players', { count: game.maxPlayers }) : t('Single player')}</dd></div>
          {game.controls && <div><dt>{t('Controls')}</dt><dd>{localized(game, 'controls', locale)}</dd></div>}
        </dl>
        {playable && !game.external && accountNotIncluded && (
          <StudioFreeGateCard pageName="creative_studio" studioId="game" modality="all" gameId={attributedGameIdFor(game)} testId="game-detail-free-gate" iconSize={18} onManageSubscription={onManageSubscription} />
        )}
        {playable && !game.external && guestNeedsSignIn && (
          <GameGuestGateCard testId="game-detail-signin-gate" gameId={attributedGameIdFor(game)} onSignIn={() => onOpenSignIn(attributedGameIdFor(game), safeGameAttributionId(game.id))} />
        )}
        {/* While the Agent works, the panel shows only status and facts; the instruction stays out of the way. */}
      </div>
      {game.external && <footer className="om-game-actions">
        {!game.multiplayer && !isExternalEmbedRemixBlocked(game.id) && <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={() => onRemix()}><RiAddLine size={16} />{t('Remix', undefined, 'game')}</Button>}
        <a className="om-button h-auto" href={game.external.postUrl} target="_blank" rel="noopener noreferrer"><RiExternalLinkLine size={15} />{t('Made by {author} · {model}', { author: game.external.author, model: game.external.model })}</a></footer>}
      {canTrailer && <div className="om-game-trailer">
        {trailerBusy ? <Button size="sm" variant="ghost" className="om-button h-auto om-game-trailer-cta" disabled><RiLoader4Line size={16} />{trailerStep && t(trailerStep.message, trailerStep.values)}{typeof trailer!.progress === 'number' ? ` · ${Math.round(trailer!.progress * 100)}%` : ''}</Button>
          : trailerReady ? <>
            <Button size="sm" variant="ghost" className="om-button h-auto om-game-trailer-cta" onClick={() => setView('trailer')}><RiFilmLine size={16} />{t('Trailer')}</Button>
            <span className="om-game-actions">
              {trailer!.projectId && <Button size="sm" variant="ghost" className="om-button h-auto" onClick={openTrailerProject}><RiEditLine size={15} />{t('Edit in Motion')}</Button>}
              <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => void startTrailer(true)}><RiRefreshLine size={15} />{t('Regenerate')}</Button>
            </span></>
          : <Button size="sm" variant="ghost" className="om-button h-auto om-game-trailer-cta" onClick={() => void startTrailer(false)}><RiFilmLine size={16} />{t('Create trailer')}</Button>}
        {trailer?.status === 'failed' && (
          <p className="om-game-trailer-error">{t('The trailer could not be made: {reason}', { reason: trailer.error ?? '' })}</p>
        )}
      </div>}
      {playable && !game.external && !mine && <footer className="om-game-actions" role="toolbar" aria-label={t('Game actions')}>
        {!game.multiplayer && <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={() => onRemix()}><RiAddLine size={16} />{t('Remix', undefined, 'game')}</Button>}
        <Tooltip label={game.favorite ? t('Remove from favorites') : t('Add to favorites')}><Button size="xs" variant="ghost" className="motion-icon-button" aria-pressed={game.favorite} aria-label={game.favorite ? t('Remove from favorites') : t('Add to favorites')} onClick={() => { const nextFavorite = !game.favorite; const suppressAuthRecovery = isCloudMode && canPromptGameInteractionSignIn(); reportGameClick('game_detail', 'favorite_game', game, { selected: nextFavorite }); act('favorite', game.favorite ? 'unfavorite' : 'favorite', () => gameApi.favorite(game.id, nextFavorite, game.source, { suppressAuthRecovery }), { action: 'game_favorite', favoriteValue: nextFavorite }); }} icon={(game.favorite ? <RiBookmarkFill size={17} /> : <RiBookmarkLine size={17} />)} /></Tooltip>
        <Tooltip label={t('Like')}><Button size="xs" variant="ghost" className="motion-icon-button" aria-pressed={game.reaction === 1} aria-label={t('Like')} onClick={() => { const nextValue: -1 | 0 | 1 = game.reaction === 1 ? 0 : 1; const suppressAuthRecovery = isCloudMode && canPromptGameInteractionSignIn(); reportGameClick('game_detail', 'like_game', game, { selected: nextValue === 1 }); act('reaction', game.reaction === 1 ? 'clear_reaction' : 'like', () => gameApi.react(game.id, nextValue, game.source, { suppressAuthRecovery }), { action: 'game_reaction', reactionValue: nextValue }); }} icon={(game.reaction === 1 ? <RiThumbUpFill size={17} /> : <RiThumbUpLine size={17} />)} /></Tooltip>
        <Tooltip label={t('Dislike')}><Button size="xs" variant="ghost" className="motion-icon-button" aria-pressed={game.reaction === -1} aria-label={t('Dislike')} onClick={() => { const nextValue: -1 | 0 | 1 = game.reaction === -1 ? 0 : -1; const suppressAuthRecovery = isCloudMode && canPromptGameInteractionSignIn(); reportGameClick('game_detail', 'dislike_game', game, { selected: nextValue === -1 }); act('reaction', game.reaction === -1 ? 'clear_reaction' : 'dislike', () => gameApi.react(game.id, nextValue, game.source, { suppressAuthRecovery }), { action: 'game_reaction', reactionValue: nextValue }); }} icon={(game.reaction === -1 ? <RiThumbDownFill size={17} /> : <RiThumbDownLine size={17} />)} /></Tooltip>
        {!cloud && (!offline ? (
          <WebPublishPopover
            targetKind="game"
            targetId={game.id}
            title={gameTitle(game)}
            revisionKey={game.updatedAt}
            compact
            lazy
            side="top"
            align="end"
            onNotify={(message, tone) => notify(message, tone ?? 'info')}
            onOpenAccount={onOpenAccount}
          />
        ) : (
          <Tooltip label={t('Share')}><Button size="xs" variant="ghost" className="motion-icon-button" aria-label={t('Share')} onClick={() => void openCloudShare()} icon={<RiShareForwardLine size={17} />} /></Tooltip>
        ))}
      </footer>}
      {playable && !game.external && mine && <footer className="om-game-actions" role="toolbar" aria-label={t('Game actions')}>
        {!game.multiplayer && onEditInSuperAgent && <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={onEditInSuperAgent}><RiGamepadLine size={16} />{t('Edit in Agent')}</Button>}
        {!cloud && canManageGameShare && (!offline ? (
          <WebPublishPopover
            targetKind="game"
            targetId={game.id}
            title={gameTitle(game)}
            revisionKey={game.updatedAt}
            compact
            lazy
            side="top"
            align="end"
            onStatusChange={setShareStatus}
            onNotify={(message, tone) => notify(message, tone ?? 'info')}
            onOpenAccount={onOpenAccount}
          />
        ) : (
          <Tooltip label={t('Share')}><Button size="xs" variant="ghost" className="motion-icon-button" aria-label={t('Share')} onClick={() => void openCloudShare()} icon={<RiShareForwardLine size={17} />} /></Tooltip>
        ))}
      </footer>}
    </aside>
    <section className="om-game-preview" aria-label={t('Preview')}>
      <header>
        {/* The code tab only exists for games whose source is ours to show. */}
        {hasCode || trailerReady ? <div className="om-segmented" role="tablist">
          <Button variant="plain" role="tab" className="om-nav-item" aria-selected={view === 'preview'} onClick={() => { if (view !== 'preview') reportGameClick('game_detail', 'game_tab', game, { game_view: 'preview' }); setView('preview'); }}><RiPlayFill size={15} />{t('Preview')}</Button>
          {hasCode && <Button variant="plain" role="tab" className="om-nav-item" aria-selected={view === 'code'} onClick={() => { if (view !== 'code') reportGameClick('game_detail', 'game_tab', game, { game_view: 'code' }); setView('code'); }}><RiCodeSSlashLine size={15} />{t('Code')}</Button>}
          {trailerReady && <Button variant="plain" role="tab" className="om-nav-item" aria-selected={view === 'trailer'} onClick={() => { if (view !== 'trailer') reportGameClick('game_detail', 'game_tab', game, { game_view: 'trailer' }); setView('trailer'); }}><RiFilmLine size={15} />{t('Trailer')}</Button>}
        </div> : <span />}
        <span className="om-game-preview-tools">
          {mine && (
            <>
              <ProjectPresenceBar
                kind="game"
                projectId={game.id}
                visibility={game.visibility}
              />
              <ProjectVisibilityControl
                visibility={game.visibility}
                isOwner={game.isOwner !== false}
                busy={visibilityBusy}
                onChangeVisibility={async (next) => {
                  if (visibilityBusy) return;
                  setVisibilityBusy(true);
                  try {
                    await gameApi.updateVisibility(game.id, next);
                    onChange({ ...game, visibility: next });
                    notify(next === 'team' ? t('Shared with team') : t('Set to private'), 'info');
                  } catch (error) {
                    notify(
                      error instanceof Error ? error.message : t('Could not update visibility.'),
                      'error',
                    );
                  } finally {
                    setVisibilityBusy(false);
                  }
                }}
              />
            </>
          )}
          {playable && !game.external && !offline && !cloud && canManageGameShare && (
            <WebPublishPopover
              targetKind="game"
              targetId={game.id}
              title={gameTitle(game)}
              revisionKey={game.updatedAt}
              autoOpen={sharePopoverAutoOpen}
              onAutoOpenConsumed={() => setSharePopoverAutoOpen(false)}
              onStatusChange={setShareStatus}
              triggerPlaysCount={mine && sharePlayStatsEnabled ? liveTriggerPlays : undefined}
              onNotify={(message, tone) => notify(message, tone ?? 'info')}
              onOpenAccount={onOpenAccount}
            />
          )}
          <Tooltip label={t('Reload game')} wrap><Button size="xs" variant="ghost" className="motion-icon-button" aria-label={t('Reload game')} disabled={!playable} onClick={() => { reportGameClick('game_detail', 'reload_game', game); setSource(null); setReload(value => value + 1); }} icon={<RiRefreshLine size={17} />} /></Tooltip>
          <Tooltip label={t('Full screen')} wrap><Button size="xs" variant="ghost" className="motion-icon-button" aria-label={t('Full screen')} disabled={!url} onClick={() => { reportGameClick('game_detail', 'fullscreen_game', game); void (view === 'preview' ? frame.current : stage.current)?.requestFullscreen?.(); }} icon={<RiFullscreenLine size={17} />} /></Tooltip>
          <Button size="sm" variant="ghost" className="om-button h-auto" disabled={!url} onClick={popout}><RiExternalLinkLine size={15} />{t('Open external')}</Button>
        </span>
      </header>
      <div ref={stage} className="om-game-stage" data-orientation={game.orientation === 'portrait' && playable && view === 'preview' ? 'portrait' : undefined}>
        {!playable && game.multiplayer ? <div className="om-game-waiting"><strong>{t('Game generation only supports single-player games.')}</strong></div>
          : !playable && game.status !== 'building' ? <GameHandoff game={game} notify={notify} onContinueInSuperAgent={onContinueInSuperAgent} />
          : !playable ? <div className="om-game-waiting"><RiLoader4Line size={28} />
            <strong>{t('Agent is running…')}</strong>
            <span className="om-muted">{t('The game will load here when it is ready.')}</span></div>
          : view === 'code' ? <pre className="om-game-code" tabIndex={0}>{source ?? t('Loading game…')}</pre>
          : view === 'trailer' && trailerReady ? <video className="om-game-trailer-video" src={trailer!.videoUrl!.replace(/^\/api\//, '/motion-api/')} controls autoPlay playsInline />
          // A creator's own site keeps its own origin; local games stay script-only.
          : game.external && !game.external.embeddable ? <div className="om-game-external">
              {coverUrl(game) && <img src={coverUrl(game)!} alt="" />}
              <div><strong>{t('This game only runs on the creator’s site.')}</strong>
                <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={popout}><RiExternalLinkLine size={15} />{t('Open original')}</Button></div>
            </div>
          : url ? (
            !mine && onFeedNext && onFeedPrevious ? (
              <SectionErrorBoundary section="game-feed-stage" resetKey={gameFrameKey}>
                <GameFeedStage
                  game={game}
                  previousGame={feedPreviousGame}
                  canGoPrevious={Boolean(feedCanGoPrevious)}
                  libraryCount={libraryCount}
                  transitionDirection={feedDirection ?? null}
                  cycledNotice={feedCycled}
                  iframeRef={frame}
                  canRemix={!game.multiplayer && !isExternalEmbedRemixBlocked(game.id)}
                  onPrevious={onFeedPrevious}
                  onNext={onFeedNext}
                  onReplay={() => { setSource(null); setReload(value => value + 1); }}
                  onRemix={!game.multiplayer && !isExternalEmbedRemixBlocked(game.id) ? onRemix : undefined}
                  onShare={!cloud || game.external ? () => void openCloudShare() : undefined}
                  trustCardViewerState
                  reactionOrder={reactionOrder}
                  onGameUpdated={onFeedGameUpdated}
                >
                  <div className="om-game-feed-frame-wrap">
                    <iframe key={gameFrameKey} ref={frame} {...(gameSourceReady && iframeUrl ? { src: iframeUrl } : {})} title={game.title} onLoad={() => { if (!gameSourceReady) return; settleV2Load('success'); if (!playReported.current) { playReported.current = true; reportGameAction('play', 'success', game); } }} onError={() => { if (!gameSourceReady) return; settleV2Load('failure', { code: 'runtime_error', category: 'product' }); }} sandbox={game.external ? 'allow-scripts allow-same-origin allow-pointer-lock allow-popups' : `allow-scripts allow-forms allow-pointer-lock${isIsolatedGameFrame(url) ? ' allow-same-origin' : ''}`} allow="fullscreen; gamepad; autoplay; clipboard-write" />
                  </div>
                </GameFeedStage>
              </SectionErrorBoundary>
            ) : (
              <iframe key={gameFrameKey} ref={frame} {...(gameSourceReady && iframeUrl ? { src: iframeUrl } : {})} title={game.title} onLoad={() => { if (!gameSourceReady) return; settleV2Load('success'); if (!playReported.current) { playReported.current = true; reportGameAction('play', 'success', game); } }} onError={() => { if (!gameSourceReady) return; settleV2Load('failure', { code: 'runtime_error', category: 'product' }); }} sandbox={game.external ? 'allow-scripts allow-same-origin allow-pointer-lock allow-popups' : `allow-scripts allow-forms allow-pointer-lock${isIsolatedGameFrame(url) ? ' allow-same-origin' : ''}`} allow="fullscreen; gamepad; autoplay; clipboard-write" />
            )
          )
          : <span className="om-muted">{t('Loading game…')}</span>}
      </div>
    </section>
  </div>;
}

/** The user's games, like the project list in the Motion editor: what the Agent is still making, then finished games. */
function GameSidebar({ games, openId, onOpen }: { games: GameCard[]; openId: string | null; onOpen: (game: GameCard) => void }) {
  const { t } = useI18n();
  const title = useGameTitle();
  const [query, setQuery] = useState('');
  // Collapsing works like the Motion editor's project list; the choice is remembered on this device.
  const [collapsed, setCollapsedState] = useState(() => { try { return localStorage.getItem('om-game-sidebar') === 'collapsed'; } catch { return false; } });
  const setCollapsed = (value: boolean) => { setCollapsedState(value); try { localStorage.setItem('om-game-sidebar', value ? 'collapsed' : 'open'); } catch { /* storage unavailable */ } };
  const toggleLabel = t(collapsed ? 'Show my games' : 'Hide my games');
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle ? games.filter(game => title(game).toLocaleLowerCase().includes(needle)) : games;
  return <aside className="om-game-sidebar" data-collapsed={collapsed} aria-label={t('My games')}>
    <div className="om-game-sidebar-head">
      {!collapsed && <h2 className="om-game-sidebar-title">{t('My games')}</h2>}
      <Tooltip label={toggleLabel} wrap><Button size="xs" variant="ghost" type="button" className="motion-icon-button" aria-expanded={!collapsed} aria-label={toggleLabel} onClick={() => setCollapsed(!collapsed)} icon={<RiSideBarLine size={16} className="motion-icon" />} /></Tooltip>
    </div>
    {!collapsed && games.length > 0 && <Input size="default" className="om-game-sidebar-search" prefix={<RiSearchLine size={15} className="text-text-muted" />} value={query} placeholder={t('Search my games')} aria-label={t('Search my games')} onChange={event => setQuery(event.target.value)} />}
    <nav className="om-game-sidebar-list">
      {shown.map(game => {
        const cover = coverUrl(game) ?? genreCovers[game.genre];
        const status = t(statusLabel(game) ?? 'Finished');
        return <Button key={game.id} variant="plain" className="om-game-sidebar-row" aria-label={collapsed ? `${title(game)} · ${status}` : undefined} aria-current={openId === game.id ? 'page' : undefined} onClick={() => onOpen(game)}>
          <span className="om-game-sidebar-thumb">{cover && <img src={cover} alt="" />}{collapsed && pending(game) && <RiLoader4Line size={12} />}</span>
          {!collapsed && <span className="om-game-sidebar-text"><strong>{title(game)}</strong>
            <span className="om-muted" data-tone={game.status}>{game.status === 'building' && <RiLoader4Line size={12} />}{status}</span></span>}
        </Button>;
      })}
      {!games.length && !collapsed && <p className="om-muted om-game-sidebar-empty">{t('Games you make appear here.')}</p>}
    </nav>
  </aside>;
}

/**
 * Handoff for a draft (or a game the Agent stopped on): OpenMotion does not run its own game Agent, so the user's
 * MCP Agent receives the complete instruction — game id, brief and execution steps — by opening Codex with it
 * prefilled or by copying it into any other Agent. The page switches to "Agent is running" once the Agent sets building.
 */
function GameHandoff({ game, notify, onContinueInSuperAgent }: { game: GameCard; notify: (message: string, tone: 'info' | 'error') => void; onContinueInSuperAgent?: (instruction: string) => void }) {
  const { t } = useI18n();
  const [instruction, setInstruction] = useState<string | null>(() => storedInstruction(game.id));
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    reportGameHandoffShown(game);
    let live = true;
    void gameApi.handoff(game.id).then(handoff => { if (!live) return; setInstruction(handoff.agentInstruction); rememberInstruction(game.id, handoff.agentInstruction); }).catch(() => { /* keep the stored copy, if any */ });
    return () => { live = false; };
  }, [game.id]);
  const copy = async () => {
    if (!instruction) return;
    reportGameInstructionCopyAttempt(game);
    try { await navigator.clipboard.writeText(instruction); reportGameAction('copy_instruction', 'success', game); setCopied(true); notify(t('Instruction copied'), 'info'); }
    catch { reportGameAction('copy_instruction', 'failure', game); notify(t('Could not copy. Select the instruction and copy it.'), 'error'); }
  };
  const stopped = game.status === 'failed';
  return <div className="om-game-handoff" data-tone={game.status}>
    {stopped ? <RiErrorWarningLine size={26} /> : <RiRobotLine size={26} />}
    <strong>{stopped ? t('The Agent stopped before finishing this game.') : t('Hand this game to your Agent')}</strong>
    <ol className="om-game-handoff-steps">
      <li>{t('Open Codex, Claude Code or another Agent connected to OpenMotion MCP.')}</li>
      <li>{t('Send the instruction below. It names this game, the brief and the steps.')}</li>
      <li>{t('This page shows “Agent is running” once the Agent starts, and the game when it is ready.')}</li>
    </ol>
    <div className="om-game-handoff-actions">
      {onContinueInSuperAgent && <Button size="sm" variant="ghost" className="om-button h-auto" data-primary disabled={!instruction} onClick={() => instruction && onContinueInSuperAgent(instruction)}><RiGamepadLine size={15} />{t('Continue in Super Agent')}</Button>}
      {/* Copy works with every Agent; the Codex link needs the Codex desktop app and only prefills a new chat (it does not send). */}
      <Button size="sm" variant="ghost" className="om-button h-auto" {...(!onContinueInSuperAgent ? { 'data-primary': true } : {})} disabled={!instruction} onClick={() => void copy()}>{copied ? <RiCheckLine size={15} /> : <RiFileCopyLine size={15} />}{copied ? t('Instruction copied') : t('Copy instruction')}</Button>
      <a className="om-button om-game-handoff-link" title={t('Needs the Codex desktop app. Opens a new chat with the instruction filled in; press send yourself.')} aria-disabled={!instruction || undefined} onClick={() => { if (instruction) reportGameClick('game_handoff', 'open_in_codex', game); }} href={instruction ? `codex://new?prompt=${encodeURIComponent(instruction)}` : undefined}><RiExternalLinkLine size={15} />{t('Open in Codex')}</a>
    </div>
    <pre className="om-game-handoff-text" tabIndex={0} aria-label={t('Agent instruction')}>{instruction ?? t('Loading instruction…')}</pre>
  </div>;
}

/**
 * Inline conversion card shown to signed-out visitors in Game Studio so high-intent AI asset
 * creation leads cleanly into OpenDesign sign-in and Plus pricing with `opengame-*` attribution.
 */
function GameGuestGateCard({ testId, gameId, onSignIn }: { testId: string; gameId?: string; onSignIn: () => void }) {
  const { locale, t } = useI18n();
  const campaign = useBlackFridayActive();
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const { safeGameId, v2WorkId, v1GameField, v2WorkField, contextGameField } = gameModalTrackingExtras(gameId);
  const markCheckoutReturn = useCheckoutReturnRefresh('creative_studio', 'studio_free_gate', { studioId: 'game', modality: 'all', ...contextGameField });
  const reportedRef = useRef(false);

  useEffect(() => {
    if (reportedRef.current) return;
    reportedRef.current = true;
    trackV2ElementViewed(
      { page: 'studio', area: 'entitlement_gate', element: 'gate', hook_id: normalizeHookId('studio_generate'), entry_id: entryId, ...(v2WorkId ? { work_id: v2WorkId } : {}) },
      { studio: 'game', workType: 'game' },
    );
    reportEntitlementGateView('creative_studio', 'studio_generate', {
      studio_id: 'game', modality: 'all', entry_id: entryId, ...(safeGameId ? { game_id: safeGameId } : {}),
      ...(campaign ? { campaign_id: YEAR_END_CAMPAIGN as 'year_end_2026' } : {}),
    });
  }, [entryId, campaign, safeGameId, v2WorkId]);

  // Shared by click and middle click, so both arm the checkout-return refresh and report the click.
  const upgrade = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    const clickedId = entryId;
    markCheckoutReturn(clickedId);
    trackV2ElementClicked(
      { page: 'studio', area: 'entitlement_gate', element: 'upgrade', hook_id: normalizeHookId('studio_free_gate'), entry_id: clickedId, ...v2WorkField },
      { studio: 'game', workType: 'game' },
    );
    routeUpgradeClick(event, 'opengame_studio_free_gate', clickedId, {
      context: { studioId: 'game', modality: 'all', ...contextGameField },
      report: destination => reportEntitlementGateClick('creative_studio', 'open_pricing', 'studio_free_gate', {
        entry_id: clickedId, studio_id: 'game', modality: 'all', destination, ...v1GameField,
        ...(campaign ? { campaign_id: YEAR_END_CAMPAIGN as 'year_end_2026' } : {}),
      }),
    });
    window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
  };

  return (
    <div className="om-creation-setup" role="status" data-testid={testId}>
      <RiSparklingLine size={18} />
      <p className="om-muted">
        {t('Sign in, then upgrade to Plus to generate 3D assets, game art, SFX, voiceovers, and video right in OpenGame. No API keys to set up.')}
      </p>
      <div className="om-control-row">
        <Button size="sm"
          type="button"
          variant="ghost"
          className="om-button h-auto"
          data-primary
          onClick={() => {
            trackV2ElementClicked(
              {
                page: 'studio',
                area: 'entitlement_gate',
                element: 'sign_in',
                hook_id: normalizeHookId('studio_generate'),
                entry_id: entryId,
                ...v2WorkField,
              },
              { studio: 'game', workType: 'game' },
            );
            reportEntitlementGateClick('creative_studio', 'start_sign_in', 'studio_generate', {
              entry_id: entryId,
              studio_id: 'game',
              modality: 'all',
              ...v1GameField,
              ...(campaign ? { campaign_id: YEAR_END_CAMPAIGN as 'year_end_2026' } : {}),
            });
            onSignIn();
          }}
        >
          <span className="om-opendesign-mark" aria-hidden="true" />
          {t('Sign in with OpenDesign')}
        </Button>
        <a
          className="om-button"
          href={campaignPricingUrl(locale, 'opengame_studio_free_gate', entryId, { studioId: 'game', modality: 'all', ...contextGameField })}
          {...pricingLinkTargetProps()}
          onAuxClick={event => { if (event.button === 1) upgrade(event); }}
          onClick={upgrade}
        >
          <RiSparklingLine size={15} />
          {campaign ? t('Upgrade · 60% OFF') : t('Upgrade to Plus')}
          <RiExternalLinkLine size={14} />
        </a>
      </div>
    </div>
  );
}

/**
 * In-place OpenDesign sign-in modal triggered automatically when a Game Studio mutation fails with
 * `401 / AUTH_REQUIRED` or when a guest starts sign-in from an inline AI-asset conversion card.
 * Delegates sign-in, cancellation, and post-login billing refresh to shared `useAccountSignIn`.
 */
function GameAuthModal({
  request,
  accountSignIn,
  onClose,
  onOpenAccount,
}: {
  request: GameAuthRequest;
  accountSignIn: ReturnType<typeof useAccountSignIn>;
  onClose: () => void;
  onOpenAccount?: () => void;
}) {
  const { t } = useI18n();
  const campaign = useBlackFridayActive();
  const [entryId] = useState(newCampaignEntryId);
  const signInStartedRef = useRef(false);
  const resumedRef = useRef(false);
  const { state: { account, refresh: refreshAccount }, busy, action: runAccountAction, refreshBilling } = accountSignIn;
  const prevStateRef = useRef<AccountSummary['state'] | undefined>(account?.state);
  const { safeGameId, v2WorkId } = gameModalTrackingExtras(request.gameId, request.workGameId);
  const modalTrackingExtra = {
    studio_id: 'game' as const, entry_id: entryId,
    ...(safeGameId ? { game_id: safeGameId } : {}),
    ...(campaign ? { campaign_id: YEAR_END_CAMPAIGN as 'year_end_2026' } : {}),
  };

  const v2HookId = normalizeHookId(request.hookId) ?? 'other_hook';

  useEffect(() => {
    trackV2ElementViewed(
      { page: 'studio', area: 'entitlement_gate', element: 'gate', hook_id: v2HookId, entry_id: entryId, ...(v2WorkId ? { work_id: v2WorkId } : {}) },
      { studio: 'game', workType: 'game' },
    );
    reportEntitlementModalView('creative_studio', request.hookId, {
      studio_id: 'game', entry_id: entryId, ...(safeGameId ? { game_id: safeGameId } : {}), ...(campaign ? { campaign_id: YEAR_END_CAMPAIGN } : {}),
    });
    void refreshAccount();
  }, [request.hookId, v2HookId, v2WorkId, entryId, safeGameId, campaign, refreshAccount]);

  const finishSignedIn = useCallback(async () => {
    if (resumedRef.current) return;
    resumedRef.current = true;
    await refreshBilling();
    onClose();
    if (request.onSignedIn) {
      void Promise.resolve(request.onSignedIn()).catch(() => {});
    }
  }, [onClose, refreshBilling, request]);

  useEffect(() => {
    const nextState = account?.state;
    const prevState = prevStateRef.current;
    prevStateRef.current = nextState;
    if (nextState === 'signed-in' && (signInStartedRef.current || (prevState && prevState !== 'signed-in'))) {
      void finishSignedIn();
    }
  }, [account?.state, finishSignedIn]);

  const authorizing = account?.state === 'authorizing';
  const reauth = request.reauth || account?.state === 'reauth-required';
  const accountError = !authorizing && account?.state !== 'signed-in' ? account?.error : undefined;

  const handleDismiss = () => {
    trackV2ElementClicked(
      {
        page: 'studio',
        area: 'entitlement_gate',
        element: 'dismiss',
        hook_id: v2HookId,
        entry_id: entryId,
        ...(v2WorkId ? { work_id: v2WorkId } : {}),
      },
      { studio: 'game', workType: 'game' },
    );
    reportEntitlementModalClick('creative_studio', 'close_modal', request.hookId, modalTrackingExtra);
    onClose();
  };

  const handleAccountAction = async (kind: 'login' | 'cancel') => {
    if (busy) return;
    const attribution = { hookId: request.hookId, entryId, ...gameStudioAttribution(safeGameId) };
    if (kind === 'login') {
      signInStartedRef.current = true;
      trackV2ElementClicked(
        {
          page: 'studio',
          area: 'entitlement_gate',
          element: 'sign_in',
          hook_id: v2HookId,
          entry_id: entryId,
          ...(v2WorkId ? { work_id: v2WorkId } : {}),
        },
        { studio: 'game', workType: 'game' },
      );
      reportEntitlementModalClick('creative_studio', 'start_sign_in', request.hookId, modalTrackingExtra);
      await runAccountAction('login', attribution);
      return;
    }
    signInStartedRef.current = false;
    trackV2ElementClicked(
      {
        page: 'studio',
        area: 'entitlement_gate',
        element: 'dismiss',
        option_value: 'cancel_sign_in',
        hook_id: v2HookId,
        entry_id: entryId,
        ...(v2WorkId ? { work_id: v2WorkId } : {}),
      },
      { studio: 'game', workType: 'game' },
    );
    reportEntitlementModalClick('creative_studio', 'cancel_sign_in', request.hookId, modalTrackingExtra);
    // Pass attribution so useAccountSignIn skips emitting a settings/account click.
    await runAccountAction('cancel', attribution);
  };

  return (
    <Modal
      open
      size="md"
      className="translate-none om-mg-popup"
      title={
        <span className="om-mg-head-title">
          <span className="om-mg-head-icon" aria-hidden="true">
            <RiUser3Line size={15} />
          </span>
          <span className="om-mg-title">
            {t(reauth ? 'Sign in again with OpenDesign' : 'Sign in with OpenDesign')}
          </span>
        </span>
      }
      labels={{ close: t('Close') }}
      footer={null}
      onOpenChange={open => { if (!open) handleDismiss(); }}
    >
      <div data-testid="game-auth-modal" className="flex flex-col gap-3">
        <div className="om-mg-body">
          <p className="om-mg-copy">
            {reauth
              ? t('Your OpenDesign session expired. Sign in again to continue building in Game Studio.')
              : t('Sign in to create, remix, and generate AI assets for your games.')}
          </p>

          {authorizing && (
            <div className="om-mg-status" data-tone="accent" role="status" data-testid="game-auth-authorizing">
              <RiLoader4Line size={15} className="animate-spin motion-reduce:animate-none" />
              <span>{t('Complete OpenDesign sign-in in your browser…')}</span>
              {account?.userCode && <code>{account.userCode}</code>}
              {account?.authorizationUrl && (
                <a
                  className="om-mg-inline-btn"
                  href={account.authorizationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    trackV2ElementClicked(
                      {
                        page: 'studio',
                        area: 'entitlement_gate',
                        element: 'sign_in',
                        option_value: 'open_browser_signin',
                        hook_id: v2HookId,
                        entry_id: entryId,
                        ...(v2WorkId ? { work_id: v2WorkId } : {}),
                      },
                      { studio: 'game', workType: 'game' },
                    );
                    reportEntitlementModalClick('creative_studio', 'open_browser_signin', request.hookId, modalTrackingExtra);
                  }}
                >
                  {t('Open sign-in page')}
                </a>
              )}
            </div>
          )}

          {accountError && (
            <div className="om-mg-status" data-tone="danger" role="alert">
              <RiErrorWarningLine size={15} />
              <span>{accountError}</span>
            </div>
          )}
        </div>

        <footer className="om-mg-foot">
          <Button variant="plain" type="button" className="om-mg-secondary" onClick={handleDismiss}>
            {t('Not now')}
          </Button>
          {!authorizing && onOpenAccount && (
            <Button
              variant="plain"
              type="button"
              className="om-mg-secondary"
              onClick={() => {
                setPendingAttribution('sign_in', request.hookId, entryId, { studioId: 'game', ...(safeGameId ? { gameId: safeGameId } : {}) });
                trackV2ElementClicked(
                  {
                    page: 'studio',
                    area: 'entitlement_gate',
                    element: 'open_account',
                    hook_id: v2HookId,
                    entry_id: entryId,
                    ...(v2WorkId ? { work_id: v2WorkId } : {}),
                  },
                  { studio: 'game', workType: 'game' },
                );
                reportEntitlementModalClick('creative_studio', 'start_sign_in', request.hookId, {
                  studio_id: 'game',
                  entry_id: entryId,
                  ...(safeGameId ? { game_id: safeGameId } : {}),
                });
                onClose();
                onOpenAccount();
              }}
            >
              {t('Open account settings')}
            </Button>
          )}
          {authorizing ? (
            <Button
              variant="plain"
              type="button"
              className="om-mg-primary"
              disabled={busy}
              onClick={() => void handleAccountAction('cancel')}
            >
              {t('Cancel sign-in')}
            </Button>
          ) : (
            <Button
              variant="plain"
              type="button"
              className="om-mg-primary"
              disabled={busy}
              onClick={() => void handleAccountAction('login')}
              data-testid="game-auth-submit"
            >
              <span className="om-opendesign-mark" aria-hidden="true" />
              <span>{t(reauth ? 'Sign in again with OpenDesign' : 'Sign in with OpenDesign')}</span>
            </Button>
          )}
        </footer>
      </div>
    </Modal>
  );
}
