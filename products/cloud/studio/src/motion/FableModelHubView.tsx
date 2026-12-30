import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { preconnect } from 'react-dom';
import type { GameCard } from '../../../shared/game-contract';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { isDesktopApp } from '../utils/platformHost';
import { startAccountLogin } from './accountLogin';
import { useAccountSummary, type CloudAccountSummary } from './AccountSettings';
import { yearEndFields } from './yearEndTracking';
import { AssetHoverVideo } from './AssetHoverVideo';
import { BackToExploreButton } from './BackToExploreButton';
import { CategoryStrip } from './CategoryStrip';
import {
  YEAR_END_CAMPAIGN,
  campaignPricingUrl,
  newCampaignEntryId,
  pricingLinkTargetProps,
  useBlackFridayActive,
} from './campaignAttribution';
import { rememberActiveTemplateAttribution, setPendingAttribution, useCheckoutReturnRefresh } from './entitlementAttribution';
import { reportHubClick } from './exploreTracking';
import { GameMasonry } from './game/GameMasonry';
import { coverUrl, isTopEarningGame } from './game/gameCatalogRuntime';
import { localizedGameDescription, localizedGameTitle } from './game/gameSuperAgent';
import './fableSpotlight.css';
import './game/gameStudio.css';
import {
  FABLE_CATEGORY_LABELS,
  fableCategoryForGenre,
  getFableCollectionGames,
  getFableSpotlightCovers,
  resolveFableAccessState,
  type FableAgentSelectionMatch,
  type FableCategoryId,
} from './model-hubs/fableCollection';
import type { ModelHub } from './modelHubs';
import { openMonetizationGate, resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import { newTrackingId } from './pageTracking';
import { openPlansDialogWith, routeUpgradeClick } from './upgradeRouting';
import { useLocalAgents } from './useLocalAgents';
import { useProviderDirectory } from './useProviderDirectory';
import { isUltraPlanTier } from './yearEndFlagships';
import { RiArrowLeftSLine, RiArrowRightLine, RiArrowRightSLine, RiArrowRightUpLine, RiCheckLine, RiCloseLine, RiGamepadLine, RiGroupLine, RiLink, RiPlayFill, RiPlugLine, RiSearchLine, RiSmartphoneLine, RiSparklingFill, RiSparklingLine } from 'open-design-ui/icons';

export interface FableModelHubViewProps {
  hub: ModelHub;
  signedIn: boolean;
  bfEntryId?: string;
  onRotateBfEntryId?: () => void;
  backLabel?: string;
  onExplore: () => void;
  onProvider: (provider: string) => void;
  onSettings: (section: 'account' | 'subscription') => void;
  onUse: () => void;
  onPlayGame?: (game: GameCard) => void;
  onBuildGame?: (preferredSelection?: FableAgentSelectionMatch | null) => void;
  onRemixGame?: (game: GameCard) => void;
}

const HOSTED_SIGN_IN_RETRY_DELAY_MS = 5_000;

const ORDERED_CATEGORIES: readonly FableCategoryId[] = [
  'all',
  'story',
  'casual',
  'racing',
  'shooter',
  'horror',
];

function canonicalHubUrl(hubId: string): string {
  if (typeof window === 'undefined') return `/model-hub/${hubId}`;
  return `${window.location.origin}/model-hub/${hubId}`;
}

function preconnectExternalGame(game: GameCard) {
  if (!game.external?.url) return;
  try {
    const origin = new URL(game.external.url).origin;
    if (origin.startsWith('http')) preconnect(origin);
  } catch {
    // Ignore malformed external URLs.
  }
}

/**
 * Curated showcase hub for model-themed game templates (first instance: Claude Fable 5.2).
 * Reuses OpenGame's native GameMasonry tiles (hover video previews + badges), native game
 * detail/play view, Fable 5.2 Super Agent model pinning, and OpenDesign sign-in/upgrade gates.
 */
export function FableModelHubView({
  hub,
  signedIn,
  bfEntryId,
  onRotateBfEntryId,
  backLabel,
  onExplore,
  onProvider,
  onSettings,
  onUse,
  onPlayGame,
  onBuildGame,
  onRemixGame,
}: FableModelHubViewProps) {
  const { t, locale } = useI18n();
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const toast = useToast();
  const { account, error: accountError } = useAccountSummary();
  const { data: agentDir } = useLocalAgents();
  const { data: providerDir } = useProviderDirectory();
  const bfActive = useBlackFridayActive();
  const isUltra = account?.state === 'signed-in' && !account.billingUnavailable && isUltraPlanTier(account.plan);
  const isTeamNonOwner = resolveWorkspaceBillingNotice(account as CloudAccountSummary | null).isTeamNonOwner;
  const [upgradeEntryId, setUpgradeEntryId] = useState(newCampaignEntryId);
  const [startingHostedSignIn, setStartingHostedSignIn] = useState(false);
  const hostedSignInAttempt = useRef<{ retryTimer?: number } | null>(null);
  const [localBfEntryId, setLocalBfEntryId] = useState(newCampaignEntryId);
  const activeBfEntryId = bfEntryId ?? localBfEntryId;
  const rotateBfEntryId = onRotateBfEntryId ?? (() => setLocalBfEntryId(newCampaignEntryId()));
  const markBfPillCheckoutReturn = useCheckoutReturnRefresh('model_hub', 'model_hub_bf_pill');
  const markPlansCheckoutReturn = useCheckoutReturnRefresh('model_hub', 'model_hub_upgrade');
  const [reducedMotion] = useState(() => (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ));

  const games = useMemo(() => getFableCollectionGames(), []);
  const spotlightCovers = useMemo(() => getFableSpotlightCovers(games), [games]);
  const access = useMemo(
    () => resolveFableAccessState({
      account,
      accountError,
      agents: agentDir?.agents,
      providers: providerDir?.providers,
    }),
    [account, accountError, agentDir?.agents, providerDir?.providers],
  );
  const resolvedSelection = access.localSelection;

  const [selectedCategory, setSelectedCategory] = useState<FableCategoryId>('all');
  const [query, setQuery] = useState('');
  const [spotlightIndex, setSpotlightIndex] = useState(0);

  const searchRef = useRef<HTMLInputElement>(null);

  const searchShortcut = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';

  const trackHub = useCallback((
    area: Parameters<typeof reportHubClick>[1],
    element: Parameters<typeof reportHubClick>[2],
    fields: Parameters<typeof reportHubClick>[3] = {},
  ) => {
    reportHubClick(hub.id, area, element, { signedIn, collection: hub.id, ...fields });
  }, [hub.id, signedIn]);

  const categoryCounts = useMemo(() => {
    const counts: Record<FableCategoryId, number> = {
      all: games.length,
      story: 0,
      casual: 0,
      racing: 0,
      shooter: 0,
      horror: 0,
    };
    for (const game of games) {
      counts[fableCategoryForGenre(game.genre)] += 1;
    }
    return counts;
  }, [games]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredGames = useMemo(() => (
    games.filter(game => {
      if (selectedCategory !== 'all' && fableCategoryForGenre(game.genre) !== selectedCategory) return false;
      if (!normalizedQuery) return true;
      const categoryLabel = t(FABLE_CATEGORY_LABELS[fableCategoryForGenre(game.genre)]);
      return [
        game.title,
        localizedGameTitle(game, locale),
        game.description,
        localizedGameDescription(game, locale),
        game.external?.author ?? '',
        categoryLabel,
      ].some(field => field.toLowerCase().includes(normalizedQuery));
    })
  ), [games, selectedCategory, normalizedQuery, locale, t]);

  useEffect(() => {
    setSelectedCategory('all'); setQuery(''); setSpotlightIndex(0);
    rememberActiveTemplateAttribution({ hubId: hub.id, hookOrigin: 'model_hub' });
  }, [hub.id]);

  const handleCopyHubUrl = async () => {
    trackHub('hub_header', 'copy');
    try {
      await navigator.clipboard.writeText(canonicalHubUrl(hub.id));
      toast.showToast(t('Collection link copied.'), 'info', 'feedback');
    } catch {
      toast.showToast(t('Could not copy the link.'), 'error', 'feedback');
    }
  };

  const clearHostedSignInAttempt = useCallback(() => {
    window.clearTimeout(hostedSignInAttempt.current?.retryTimer);
    hostedSignInAttempt.current = null;
    setStartingHostedSignIn(false);
  }, []);

  useEffect(() => {
    // BFCache can restore the hub after a user backs out of the external login page.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) clearHostedSignInAttempt();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      window.clearTimeout(hostedSignInAttempt.current?.retryTimer);
      hostedSignInAttempt.current = null;
    };
  }, [clearHostedSignInAttempt]);

  const openSignIn = (area: 'hub_hero' | 'hub_availability') => {
    const hostedWeb = getCachedCloudDisklessMode() && !isDesktopApp();
    if (hostedWeb && hostedSignInAttempt.current) return;
    const clickedId = newTrackingId();
    trackHub(area, 'sign_in', { hookId: 'model_hub_signin', entryId: clickedId });
    const openAccountSettings = () => {
      setPendingAttribution('sign_in', 'model_hub_signin', clickedId, { studioId: 'game', hubId: hub.id });
      onSettings('account');
    };
    if (hostedWeb) {
      const attempt: { retryTimer?: number } = {};
      hostedSignInAttempt.current = attempt;
      setStartingHostedSignIn(true);
      void startAccountLogin({ hookId: 'model_hub_signin', entryId: clickedId, studioId: 'game', hubId: hub.id })
        .then(() => {
          if (hostedSignInAttempt.current !== attempt) return;
          // The navigation was requested, not necessarily committed. Keep the
          // guard until the browser leaves or a bounded retry window elapses.
          attempt.retryTimer = window.setTimeout(clearHostedSignInAttempt, HOSTED_SIGN_IN_RETRY_DELAY_MS);
        })
        .catch(() => {
          if (hostedSignInAttempt.current !== attempt) return;
          clearHostedSignInAttempt();
          openAccountSettings();
        });
      return;
    }
    openAccountSettings();
  };

  // Shown only to a signed-in account: opens the console plans dialog directly, falling back to Settings › Subscription.
  const openSubscriptionUpgrade = (area: 'hub_hero' | 'hub_availability') => {
    if (isTeamNonOwner) return;
    const clickedId = newTrackingId();
    markPlansCheckoutReturn(clickedId);
    void openPlansDialogWith({ hookId: 'model_hub_upgrade', entryId: clickedId, studioId: 'game', modality: 'all', hubId: hub.id }).then(
      () => trackHub(area, 'view_plans', { hookId: 'model_hub_upgrade', entryId: clickedId, destination: 'amr_plans' }),
      () => {
        trackHub(area, 'view_plans', { hookId: 'model_hub_upgrade', entryId: clickedId });
        setPendingAttribution('subscription', 'model_hub_upgrade', clickedId, { studioId: 'game', modality: 'all', hubId: hub.id });
        onSettings('subscription');
      },
    );
  };

  const launchBuildWithFable = () => {
    trackHub('hub_hero', 'open_in_studio', { model: resolvedSelection?.model ?? hub.id });
    if (onBuildGame) {
      onBuildGame(resolvedSelection);
      return;
    }
    onUse();
  };

  const handleHeroBuildClick = () => {
    if (access.requiresSignIn) {
      openSignIn('hub_hero');
      return;
    }
    if (access.requiresUpgradeGate) {
      const clickedId = upgradeEntryId;
      trackHub('hub_hero', 'view_plans', {
        hookId: 'model_hub_upgrade',
        entryId: clickedId,
        ...(bfActive ? { campaignId: YEAR_END_CAMPAIGN } : {}),
      });
      openMonetizationGate({
        kind: 'balance',
        reason: 'plan_not_included',
        pageName: 'model_hub',
        studioId: 'game',
        modality: 'all',
        hookId: 'model_hub_upgrade', entryId: clickedId, hubId: hub.id, subGate: 'hero',
        onRecovered: () => {
          launchBuildWithFable();
        },
      });
      setUpgradeEntryId(newCampaignEntryId());
      return;
    }
    launchBuildWithFable();
  };

  const openGameDetail = (
    game: GameCard,
    area: Parameters<typeof reportHubClick>[1],
    position?: number,
  ) => {
    trackHub(area, 'open_game', { game, ...(position !== undefined ? { position } : {}) });
    if (onPlayGame) {
      onPlayGame(game);
      return;
    }
    if (onBuildGame) {
      onBuildGame(resolvedSelection);
      return;
    }
    onUse();
  };

  const launchRemix = (
    game: GameCard,
    area: Parameters<typeof reportHubClick>[1],
  ) => {
    trackHub(area, 'remix_game', { game });
    if (onRemixGame) {
      onRemixGame(game);
      return;
    }
    onUse();
  };

  const eyebrowText = t(hub.eyebrow);
  const summaryText = t(hub.summary);
  const primaryCtaText = access.requiresSignIn
    ? (access.kind === 'reauth-required'
      ? t('Sign in again')
      : access.kind === 'authorizing'
        ? t('Check sign-in')
        : t('Sign in to use {model} now', { model: hub.latestModel }))
    : access.requiresUpgradeGate
      ? t('Upgrade to use {model}', { model: hub.latestModel })
      : t(hub.primaryCta ?? 'Build with Fable 5.2');
  const spotlightCount = spotlightCovers.length;
  const activeSpotlightIndex = spotlightCount > 0 ? spotlightIndex % spotlightCount : 0;
  const featuredGame = spotlightCovers[activeSpotlightIndex]?.game ?? games[0] ?? null;
  const stepSpotlight = (delta: number) => {
    if (spotlightCount < 2) return;
    setSpotlightIndex(prev => (prev + delta + spotlightCount) % spotlightCount);
  };
  const pricingHref = campaignPricingUrl(locale, 'opengame_model_hub_bf_pill', activeBfEntryId, { studioId: 'game', modality: 'all', hubId: hub.id });
  // The pill opens the console plans dialog; a guest signs in first and the dialog follows.
  const claimBfOffer = (event: ReactMouseEvent<HTMLAnchorElement>) => {
    if (isTeamNonOwner) { event.preventDefault(); return; }
    const clickedId = activeBfEntryId;
    markBfPillCheckoutReturn(clickedId);
    event.currentTarget.href = campaignPricingUrl(locale, 'opengame_model_hub_bf_pill', clickedId, {
      studioId: 'game', modality: 'all', hubId: hub.id, persistAuthContext: true,
    });
    routeUpgradeClick(event, 'opengame_model_hub_bf_pill', clickedId, {
      context: { studioId: 'game', modality: 'all', hubId: hub.id },
      report: destination => trackHub('hub_header', 'claim_offer', {
        hookId: 'model_hub_bf_pill',
        entryId: clickedId,
        yearEnd: yearEndFields('ye_07', { account, campaign: true }),
        destination,
      }),
    });
    window.setTimeout(rotateBfEntryId, 0);
  };

  return (
    <main className="om-explore om-model-hub-page om-fable-hub-page"
      onKeyDown={event => {
        if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
        event.preventDefault();
        event.currentTarget.scrollTop = 0;
        searchRef.current?.focus();
      }}
    >
      <div className="om-fable-toolbar-row">
        <header className="om-gallery-header">
          <div className="om-gallery-wordmark">
            <BackToExploreButton
              label={backLabel}
              onClick={() => {
                trackHub('hub_header', 'back_to_explore');
                onExplore();
              }}
            />
            <span className="om-gallery-page-label">{hub.latestModel}</span>
          </div>

          <div className="om-control-row om-gallery-header-actions">
            <Input
              ref={searchRef}
              size="default"
              type="search"
              className="om-search-field"
              prefix={<RiSearchLine size={16} className="text-text-muted" />}
              suffix={query ? (
                <Button
                  variant="plain"
                  type="button"
                  aria-label={t('Clear')}
                  onClick={() => setQuery('')}
                >
                  <RiCloseLine size={13} />
                </Button>
              ) : (
                <kbd>{searchShortcut}</kbd>
              )}
              maxLength={200}
              value={query}
              onChange={event => setQuery(event.target.value)}
              onFocus={() => trackHub('hub_header', 'search_focus')}
              placeholder={t('Search games, creators…')}
              aria-label={t('Search games')}
            />

            <Button size="sm"
              type="button"
              variant="ghost"
              className="om-button h-auto om-fable-share-btn"
              onClick={() => void handleCopyHubUrl()}
            >
              <RiLink size={15} />
              <span>{t('Copy link')}</span>
            </Button>
          </div>
        </header>
      </div>

      <div className="om-discovery-page om-model-hub om-fable-hub" data-hub={hub.id}>
        <header className="om-fable-hero">
          <div className="om-fable-hero-copy">
            <div className="om-fable-hero-eyebrow">
              <span className="om-fable-model-pill">
                <RiSparklingLine size={14} />
                <span>{eyebrowText} · {hub.vendor}</span>
              </span>
              {bfActive && !isUltra && !isTeamNonOwner && (
                <a className="om-hub-promo-pill" href={pricingHref} {...pricingLinkTargetProps()} onAuxClick={event => { if (event.button === 1) claimBfOffer(event); }} onClick={claimBfOffer}>{t('Up to 60% Off')}</a>
              )}
            </div>

            <h1>{hub.latestModel}</h1>
            <p>{summaryText}</p>

            {hub.highlights && hub.highlights.length > 0 && (
              <ul className="om-fable-highlights" aria-label={t('Model capabilities')}>
                {hub.highlights.map(item => (
                  <li key={item}>
                    <RiCheckLine size={13} />
                    <span>{t(item)}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="om-fable-hero-actions">
              <Button size="sm"
                type="button"
                variant="primary"
                className="om-button h-auto"
                data-primary
                disabled={startingHostedSignIn}
                onClick={handleHeroBuildClick}
              >
                <span>{primaryCtaText}</span>
                <RiArrowRightLine size={16} />
              </Button>

              {featuredGame && (
                <Button size="sm"
                  type="button"
                  variant="ghost"
                  className="om-button h-auto"
                  onClick={() => openGameDetail(featuredGame, 'hub_hero', activeSpotlightIndex + 1)}
                >
                  <RiPlayFill size={15} />
                  <span>{t('Play featured game')}</span>
                </Button>
              )}
            </div>

            {!access.canBuildDirectly && ((access.kind === 'plan-upgrade-required' && !isTeamNonOwner) || modelProvidersEnabled) && (
              <div className="om-fable-access-hint" data-access-state={access.kind}>
                {access.kind === 'plan-upgrade-required' && !isTeamNonOwner && (
                  <Button
                    type="button"
                    variant="plain"
                    className="om-fable-access-hint-link"
                    onClick={() => openSubscriptionUpgrade('hub_availability')}
                  >
                    {t('View plans')}
                  </Button>
                )}
                {modelProvidersEnabled && (
                  <Button
                    type="button"
                    variant="plain"
                    className="om-fable-access-hint-link"
                    onClick={() => {
                      trackHub('hub_availability', 'connect_key');
                      onProvider('anthropic');
                    }}
                  >
                    <RiPlugLine size={13} />
                    <span>{t('Connect your own API key')}</span>
                  </Button>
                )}
              </div>
            )}
          </div>

          {spotlightCount > 0 && (
            <div
              className="om-fable-hero-showcase"
              aria-label={t('Featured showcase')}
              onKeyDown={event => {
                if (event.key === 'ArrowLeft') {
                  event.preventDefault();
                  stepSpotlight(-1);
                } else if (event.key === 'ArrowRight') {
                  event.preventDefault();
                  stepSpotlight(1);
                }
              }}
            >
              <div className="om-fable-hero-stack">
                {spotlightCovers.map(({ game, cover, previewUrl }, index) => {
                  const title = localizedGameTitle(game, locale);
                  const offset = (index - activeSpotlightIndex + spotlightCount) % spotlightCount;
                  const isFront = offset === 0;
                  const layer = offset === 0 ? 2 : offset === 1 ? 1 : 0;
                  return (
                    <Button
                      key={game.id}
                      type="button"
                      variant="plain"
                      className="om-fable-hero-stack-card"
                      data-layer={layer}
                      data-front={isFront ? 'true' : undefined}
                      aria-label={isFront ? t('Try game: {title}', { title }) : title}
                      onPointerEnter={() => preconnectExternalGame(game)}
                      onClick={() => {
                        if (!isFront) {
                          setSpotlightIndex(index);
                          return;
                        }
                        openGameDetail(game, 'hub_hero', index + 1);
                      }}
                    >
                      <img src={cover} alt="" />
                      {isFront && previewUrl && !reducedMotion && (
                        <AssetHoverVideo src={previewUrl} className="om-fable-hero-stack-video" />
                      )}
                      {isFront && (
                        <div className="om-fable-hero-stack-caption">
                          <span className="om-fable-hero-stack-play">
                            <RiPlayFill size={12} />
                            <span>{t('Try game')}</span>
                          </span>
                          <strong>{title}</strong>
                          {game.external?.author && <small>{game.external.author}</small>}
                        </div>
                      )}
                    </Button>
                  );
                })}
              </div>
              {spotlightCount > 1 && (
                <div className="om-fable-hero-stack-controls">
                  <Button
                    type="button"
                    variant="plain"
                    className="om-fable-hero-stack-nav"
                    aria-label={t('Previous')}
                    onClick={() => stepSpotlight(-1)}
                  >
                    <RiArrowLeftSLine size={16} />
                  </Button>
                  <div className="om-fable-hero-stack-dots">
                    {spotlightCovers.map(({ game }, index) => {
                      const title = localizedGameTitle(game, locale);
                      const active = index === activeSpotlightIndex;
                      return (
                        <Button
                          key={game.id}
                          type="button"
                          variant="plain"
                          className="om-fable-hero-stack-dot"
                          data-active={active ? 'true' : undefined}
                          aria-label={title}
                          aria-current={active ? 'true' : undefined}
                          onClick={() => setSpotlightIndex(index)}
                        >
                          <span aria-hidden="true" />
                        </Button>
                      );
                    })}
                  </div>
                  <Button
                    type="button"
                    variant="plain"
                    className="om-fable-hero-stack-nav"
                    aria-label={t('Next')}
                    onClick={() => stepSpotlight(1)}
                  >
                    <RiArrowRightSLine size={16} />
                  </Button>
                </div>
              )}
            </div>
          )}
        </header>

        <section className="om-fable-catalog" aria-label={t('Curated Fable 5.2 games')}>
          <div className="om-fable-toolbar">
            <CategoryStrip label={t('Showcase categories')} selection={selectedCategory} plainArrows>
              {ORDERED_CATEGORIES.map(categoryId => {
                const count = categoryCounts[categoryId];
                if (categoryId !== 'all' && count === 0) return null;
                const active = selectedCategory === categoryId;
                return (
                  <Button size="sm"
                    key={categoryId}
                    type="button"
                    variant="ghost"
                    className="om-button om-filter-pill"
                    aria-pressed={active}
                    onClick={() => {
                      if (selectedCategory !== categoryId) {
                        trackHub('hub_videos', 'category_select', { filter: categoryId });
                      }
                      setSelectedCategory(categoryId);
                    }}
                  >
                    {t(FABLE_CATEGORY_LABELS[categoryId])}
                  </Button>
                );
              })}
            </CategoryStrip>

            {(selectedCategory !== 'all' || normalizedQuery) && (
              <span className="om-muted om-fable-status-note">
                {t('Showing {shown} of {total}', { shown: filteredGames.length, total: games.length })}
              </span>
            )}
          </div>

          <div className="om-fable-grid-stage">
            {filteredGames.length > 0 ? (
              <GameMasonry
                key={`${hub.id}-${selectedCategory}`}
                games={filteredGames}
                active
                minColumn={280}
                gap={12}
                className="om-game-masonry om-fable-masonry"
                columnClassName="om-game-masonry-column"
                render={(game, coverAspectRatio, preview) => {
                  const title = localizedGameTitle(game, locale);
                  const description = localizedGameDescription(game, locale);
                  const cover = coverUrl(game);
                  const categoryId = fableCategoryForGenre(game.genre);
                  const author = game.external?.author;
                  const postUrl = game.external?.postUrl;
                  const isTopEarning = isTopEarningGame(game);
                  const index = filteredGames.indexOf(game);

                  return (
                    <article
                      key={game.id}
                      className="om-fable-game-tile"
                      data-game-id={game.id}
                      data-orientation={game.orientation ?? 'landscape'}
                      data-game-preview-id={game.id}
                    >
                      <Button
                        type="button"
                        variant="plain"
                        className="om-fable-game-tile-cover"
                        style={{ aspectRatio: coverAspectRatio }}
                        aria-label={t('Try game: {title}', { title })}
                        title={description}
                        onClick={() => openGameDetail(game, 'hub_videos', index >= 0 ? index + 1 : undefined)}
                      >
                        {cover ? (
                          <img src={cover} alt="" loading="lazy" decoding="async" />
                        ) : (
                          <span className="om-fable-game-tile-placeholder">
                            <RiGamepadLine size={24} />
                            <span>{title}</span>
                          </span>
                        )}
                        {preview}
                        {isTopEarning ? (
                          <span className="om-game-tag-featured">
                            <RiSparklingFill size={11} />
                            <span>{t('Top earning')}</span>
                          </span>
                        ) : (
                          <span className="om-fable-game-corner-badge">
                            {t(FABLE_CATEGORY_LABELS[categoryId])}
                          </span>
                        )}
                        {game.orientation === 'portrait' && !game.multiplayer && (
                          <span className="om-fable-game-sub-badge">
                            <RiSmartphoneLine size={12} />
                            <span>{t('Portrait')}</span>
                          </span>
                        )}
                        {game.multiplayer && (
                          <span className="om-fable-game-sub-badge">
                            <RiGroupLine size={12} />
                            <span>{t('{count} players', { count: game.maxPlayers })}</span>
                          </span>
                        )}
                      </Button>

                      <div className="om-fable-game-tile-actions">
                        <Button
                          type="button"
                          variant="plain"
                          className="om-fable-game-tile-remix"
                          title={`${t('Remix')}: ${title}`}
                          aria-label={`${t('Remix')}: ${title}`}
                          onClick={() => launchRemix(game, 'hub_videos')}
                        >
                          <RiSparklingLine size={12} />
                          <span>{t('Remix')}</span>
                        </Button>
                      </div>

                      <div className="om-fable-game-tile-meta">
                        {cover && (
                          <span className="om-fable-game-tile-icon" aria-hidden="true">
                            <img src={cover} alt="" />
                          </span>
                        )}
                        <strong title={title}>{title}</strong>
                        <div className="om-fable-game-tile-right">
                          {author && postUrl && (
                            <a
                              className="om-fable-game-tile-author"
                              href={postUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={t('Original post by {author}', { author })}
                              onClick={() => trackHub('hub_videos', 'open_external', { game, position: index >= 0 ? index + 1 : undefined })}
                            >
                              <span>{author}</span>
                              <RiArrowRightUpLine size={11} />
                            </a>
                          )}
                          <span className="om-fable-game-tile-cue" aria-hidden="true">
                            <RiPlayFill size={12} />
                            <span>{t('Try game')}</span>
                          </span>
                        </div>
                      </div>
                    </article>
                  );
                }}
              />
            ) : (
              <div className="om-discovery-empty om-fable-empty">
                <p className="om-muted">{t('No games match these filters.')}</p>
                {query && (
                  <Button size="sm"
                    type="button"
                    variant="ghost"
                    className="om-button h-auto"
                    onClick={() => setQuery('')}
                  >
                    {t('Clear')}
                  </Button>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      <StudioToastViewport {...toast} />
    </main>
  );
}
