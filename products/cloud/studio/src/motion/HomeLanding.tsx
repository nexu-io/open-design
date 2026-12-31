import { FeaturedModelPreview, SeedanceCover } from './FeaturedModelPreview';
import { SectionErrorBoundary } from '../components/SectionErrorBoundary';
import { Button } from 'open-design-ui/button';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { currentProductId } from '../../../shared/product-identity';
import { isKnownCloudGuest, useCloudDisklessMode } from '../utils/cloudRuntime';
import { useI18n } from '../i18n/I18n';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { BrandLogo } from '../../../packages/design-system/react/BrandLogo';
import { send, slugField } from './reporting';
import { trackV2ElementClicked } from './trackingV2';
import { isSeedance26, useSeedanceImpression } from './seedanceTracking';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import { homeBriefHandoff, queueSuperAgentHandoff } from './superAgentHandoff';
import { clearAuthPendingDraft, isHomeBriefDraftAction, matchesAuthReturnPath, readAuthPendingDraft } from './authRecoveryStore';
import { getPrivateStorageEpoch, isCurrentPrivateStorageEpoch } from './swrCache';
import { readInitialPendingBrief, usePendingBriefAutoResume } from './usePendingBriefAutoResume';
import { useOptionalWorkspaceChrome } from './WorkspaceChromeContext';
import { modelHubCardById, modelHubCards, type ModelHubCardMeta } from './modelHubCards';
import { safePrismMediaUrl, type ExploreFeaturedModelItem, type ExplorePageContent } from './explorePageClient';
import { useUnsentContent } from './unsentContent';
import { useRotatingIndex } from './HomePromptBox';
import { HomeModelGrid } from './HomeModelGrid';
import { HorizontalRail } from './HorizontalRail';
import type { StudioDestination } from './creativeStudios';
import happyWanPreviewVideo from './model-hubs/hellowan/explore-featured-happywan.mp4?no-inline';
import happyWanWordmark from './model-hubs/hellowan/wordmark.webp';
import nanoBananaHeroVideo from './model-hubs/nano-banana-3/explore-featured-nano-banana-3.mp4?no-inline';
import nanoBananaHeroPoster from './model-hubs/nano-banana-3/hero-car.webp';
import seedancePreviewVideo from './model-hubs/seedance-2-5/explore-featured-seedance-2-5.mp4?no-inline';
import seedanceWordmark from './model-hubs/seedance-2-5/wordmark.webp';
import seedance26PreviewVideo from './model-hubs/seedance-2-6/explore-featured-seedance-2-6.mp4?no-inline';
import seedance26Wordmark from './model-hubs/seedance-2-6/wordmark.svg';
import { HOME_PLACEHOLDER_MODES, HOME_PLACEHOLDER_PROMPTS } from '../../../shared/home-placeholder-prompts';
import './homeLanding.css';
import { RiArrowRightLine, RiArrowRightUpLine } from 'open-design-ui/icons';

/** Rotating hint prompts in the Agent box, aligned with Super Agent ("Create") rotating placeholders. */
const AGENT_HINTS = HOME_PLACEHOLDER_PROMPTS.map((text, index) => ({
  text,
  mode: HOME_PLACEHOLDER_MODES[index],
}));

/**
 * The general Agent entry: type a brief and send it straight into a new Super Agent chat. Sending an empty box
 * prefills the hint shown instead (never sends it), so the visitor can adjust it first.
 */
function AgentCard({ active, cloudMode, homeBriefRef, onSubmit }: { active: boolean; cloudMode: boolean; homeBriefRef?: RefObject<string>; onSubmit: (handoff: SuperAgentHandoffPayload) => void }) {
  const { t } = useI18n();
  const chrome = useOptionalWorkspaceChrome();
  const [draft, setDraftState] = useState(() => homeBriefRef?.current || readInitialPendingBrief(cloudMode));
  const prevHomeBriefRef = useRef(homeBriefRef);
  const setDraft = (next: string) => {
    if (homeBriefRef) homeBriefRef.current = next;
    setDraftState(next);
  };
  useEffect(() => {
    if (prevHomeBriefRef.current !== homeBriefRef) {
      prevHomeBriefRef.current = homeBriefRef;
      // First sign-in replaces the ref. Only restore a pending brief still valid for this account and route.
      setDraftState(homeBriefRef?.current || readInitialPendingBrief(cloudMode));
      return;
    }
    if (homeBriefRef) homeBriefRef.current = draft;
  }, [homeBriefRef, draft, cloudMode]);
  const clearBackup = usePendingBriefAutoResume({
    enabled: cloudMode, chrome, draft,
    backup: { active, composer: 'home', setDraft: setDraftState },
    page: 'explore', studio: 'super_agent', viewKeyPrefix: 'home_brief_autosend',
    onResume: (prompt, key) => { clearBackup(); setDraft(''); onSubmit(homeBriefHandoff(prompt, key)); },
  });
  const hint = AGENT_HINTS[useRotatingIndex(AGENT_HINTS.length) % AGENT_HINTS.length];
  useUnsentContent(() => Boolean(draft.trim()));
  const label = t('Create anything');
  const draftEpoch = getPrivateStorageEpoch();
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!isCurrentPrivateStorageEpoch(draftEpoch)) return;
    const prompt = draft.trim();
    if (!prompt) {
      onSubmit({
        prompt: t(hint.text),
        ...(hint.mode ? { mode: hint.mode } : {}),
        newChat: true,
        autoSend: false,
        interactionTrack: 'direct',
        supportsChoiceCard: false,
      });
    } else if (cloudMode) {
      if (chrome?.startGuestSignIn && (chrome.guestMode || isKnownCloudGuest())) {
        chrome.startGuestSignIn({ action: 'create_brief', instruction: draft });
        return;
      }
      clearBackup();
      const pending = readAuthPendingDraft();
      const saved = isHomeBriefDraftAction(pending?.action) && matchesAuthReturnPath(pending?.returnTo ?? '') ? pending : null;
      if (saved) clearAuthPendingDraft();
      onSubmit(homeBriefHandoff(prompt, saved?.instruction?.trim() === prompt ? saved.idempotencyKey : crypto.randomUUID()));
    } else {
      onSubmit({ prompt, newChat: true, autoSend: true, interactionTrack: 'creative-align', supportsChoiceCard: true });
    }
    setDraft('');
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };
  return (
    <form className="om-home-card om-home-agent" onSubmit={submit}>
      <span className="om-home-agent-brand"><BrandLogo variant="editor" /></span>
      <span className="om-home-agent-tagline">{label}</span>
      <div className="om-home-agent-prompt">
        <textarea className="om-home-agent-input" aria-label={label} placeholder={t(hint.text)} rows={3}
          value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={onKeyDown} />
        <Button variant="plain" type="submit" className="om-home-agent-go" aria-label={t('Send')}><RiArrowRightLine size={16} /></Button>
      </div>
    </form>
  );
}

type ResolvedModelHubCard = ModelHubCardMeta & {
  previewVideoUrl?: string;
  wordmarkUrl?: string;
  prelocalizedVendor?: boolean;
};

type ModelHubCardInteraction = {
  onHoverChange?: (hovered: boolean) => void;
};

function NanoBananaFeaturedCard({ hub, active, onOpen, onHoverChange }: { hub: ResolvedModelHubCard; active: boolean; onOpen: () => void } & ModelHubCardInteraction) {
  return (
    <div
      className="om-home-card om-home-studio om-home-model om-home-model-featured"
      data-hub={hub.id}
      onMouseEnter={onHoverChange ? () => onHoverChange(true) : undefined}
      onMouseLeave={onHoverChange ? () => onHoverChange(false) : undefined}
    >
      <Button
        variant="plain"
        type="button"
        className="om-home-model-featured-trigger"
        aria-label={hub.title}
        onClick={onOpen}
      >
        <FeaturedModelPreview
          active={active}
          poster={hub.poster || nanoBananaHeroPoster}
          src={hub.previewVideoUrl || nanoBananaHeroVideo}
          posterClassName="om-home-model-featured-art"
          videoClassName="om-home-model-featured-art"
          eager
        />
        <span className="om-home-model-featured-body">
          <span className="om-home-model-featured-brand" aria-hidden="true">
            <BrandLogo variant="editor" compact />
          </span>
          <strong className="om-home-model-featured-title" lang="en" data-prism-field="title">{hub.title}</strong>
        </span>
      </Button>
    </div>
  );
}

function HappyWanFeaturedCard({ hub, active, onOpen, onHoverChange }: { hub: ResolvedModelHubCard; active: boolean; onOpen: () => void } & ModelHubCardInteraction) {
  return (
    <Button
      variant="plain"
      type="button"
      className="om-home-card om-home-studio om-home-model om-home-model-hellowan"
      data-hub={hub.id}
      aria-label={hub.title}
      onClick={onOpen}
      onMouseEnter={onHoverChange ? () => onHoverChange(true) : undefined}
      onMouseLeave={onHoverChange ? () => onHoverChange(false) : undefined}
    >
      <FeaturedModelPreview active={active} poster={hub.poster} src={hub.previewVideoUrl || happyWanPreviewVideo}
        posterClassName="om-home-hellowan-art" videoClassName="om-home-hellowan-video" />
      <span className="om-home-hellowan-lockup" aria-hidden="true">
        <span className="om-home-hellowan-brand">
          <BrandLogo variant="editor" compact />
        </span>
        <img className="om-home-hellowan-wordmark" src={hub.wordmarkUrl || happyWanWordmark} alt="" />
      </span>
      <span className="sr-only" data-prism-field="title">{hub.title}</span>
    </Button>
  );
}

const SEEDANCE_CARD_POSTER = 'https://static-public-media.higgsfield.ai/katana-presets/ca5b7b18-27be-487c-9cd2-f31a745e7973.webp';

function SeedanceFeaturedCard({ hub, active, onOpen, onHoverChange }: { hub: ResolvedModelHubCard; active: boolean; onOpen: () => void } & ModelHubCardInteraction) {
  const isSeedance26 = hub.id === 'seedance-2-6';
  return (
    <Button
      variant="plain"
      type="button"
      className="om-home-card om-home-studio om-home-model om-home-model-seedance"
      data-hub={hub.id}
      aria-label={hub.title}
      onClick={onOpen}
      onMouseEnter={onHoverChange ? () => onHoverChange(true) : undefined}
      onMouseLeave={onHoverChange ? () => onHoverChange(false) : undefined}
    >
      <SeedanceCover active={active} eager={isSeedance26}
        poster={hub.poster || (isSeedance26 ? hub.poster : SEEDANCE_CARD_POSTER)}
        src={hub.previewVideoUrl || (isSeedance26 ? seedance26PreviewVideo : seedancePreviewVideo)}
        wordmark={hub.wordmarkUrl || (isSeedance26 ? seedance26Wordmark : seedanceWordmark)} />
      <span className="sr-only" data-prism-field="title">{hub.title}</span>
    </Button>
  );
}

function ModelHubCard({ hub, active, onOpen, onHoverChange }: { hub: ResolvedModelHubCard; active: boolean; onOpen: () => void } & ModelHubCardInteraction) {
  const { t } = useI18n();
  if (hub.id === 'nano-banana-3') {
    return <NanoBananaFeaturedCard hub={hub} active={active} onOpen={onOpen} onHoverChange={onHoverChange} />;
  }
  if (hub.id === 'happywan') {
    return <HappyWanFeaturedCard hub={hub} active={active} onOpen={onOpen} onHoverChange={onHoverChange} />;
  }
  if (hub.id === 'seedance-2-5' || hub.id === 'seedance-2-6') {
    return <SeedanceFeaturedCard hub={hub} active={active} onOpen={onOpen} onHoverChange={onHoverChange} />;
  }
  return (
    <Button variant="plain" type="button" className="om-home-card om-home-studio om-home-model" data-hub={hub.id} onClick={onOpen}
      onMouseEnter={onHoverChange ? () => onHoverChange(true) : undefined}
      onMouseLeave={onHoverChange ? () => onHoverChange(false) : undefined}>
      <img src={hub.poster} alt="" loading="lazy" />
      <span className="om-home-studio-label om-home-model-label">
        <small data-prism-field="vendor">{hub.prelocalizedVendor ? hub.vendor : t(hub.vendor)}</small>
        <span data-prism-field="title">{t(hub.title)}<RiArrowRightUpLine size={14} /></span>
      </span>
    </Button>
  );
}

function resolveFeaturedHubCards(items: readonly ExploreFeaturedModelItem[], gamesEnabled: boolean): ResolvedModelHubCard[] {
  const resolved: ResolvedModelHubCard[] = [];
  for (const item of items) {
    if (item.enabled === false) continue;
    if (!gamesEnabled && item.id === 'fable-5-2') continue;
    const base = modelHubCardById[item.id];
    if (!base) continue;
    const defaultPoster = item.id === 'nano-banana-3'
      ? nanoBananaHeroPoster
      : item.id === 'seedance-2-5'
        ? SEEDANCE_CARD_POSTER
        : base.poster;
    resolved.push({
      ...base,
      title: item.title || base.title,
      latestModel: item.latestModel || base.latestModel,
      vendor: item.vendor || base.vendor,
      kind: item.kind ?? base.kind,
      poster: safePrismMediaUrl(item.posterUrl) ?? defaultPoster,
      previewVideoUrl: safePrismMediaUrl(item.previewVideoUrl),
      wordmarkUrl: safePrismMediaUrl(item.wordmarkUrl),
      prelocalizedVendor: Boolean(item.vendor),
    });
  }
  return resolved;
}

/** The landscape home page: the Agent entry (when the Year-End hero is not rendered above it), the model hubs, optional editorial slot, then the model grid. */
export function HomeLanding({ showCampaignHero, modelsFirst = false, exploreConfig, active, homeBriefRef, onExpireCampaign, onMarkGridCheckoutReturn, onOpenModelHub, onOpenAgent, onOpenModel, afterModelsSlot }: {
  /** Whether an active campaign card should appear beside the model grid. */
  showCampaignHero: boolean;
  /** Start with the featured model rail instead of the agent composer. */
  modelsFirst?: boolean;
  /** Optional Prism Explore page configuration; when loaded, omitted sections stay hidden. */
  exploreConfig?: ExplorePageContent | null;
  active: boolean;
  homeBriefRef?: RefObject<string>;
  onExpireCampaign: () => void;
  onMarkGridCheckoutReturn?: (entryId: string) => void;
  onOpenModelHub: (id: string) => void;
  onOpenAgent: () => void;
  onOpenModel: (target: StudioDestination) => void;
  /** Optional shelf rendered directly below the featured model strip (e.g. PR #747 Hot Games remix rail). */
  afterModelsSlot?: ReactNode;
}) {
  const { t } = useI18n();
  const gamesEnabled = useCloudFeatureEnabled('gameStudio');
  const cloudMode = useCloudDisklessMode();
  const hostedGame = cloudMode && currentProductId() === 'opengame';
  const showAgent = !hostedGame || gamesEnabled;
  const hubs: ResolvedModelHubCard[] = exploreConfig
    ? (exploreConfig.featuredModels ? resolveFeaturedHubCards(exploreConfig.featuredModels.items, gamesEnabled) : [])
    : modelHubCards
      .filter(hub => gamesEnabled || hub.id !== 'fable-5-2')
      .map(hub => ({
        ...hub,
        poster: hub.id === 'nano-banana-3'
          ? nanoBananaHeroPoster
          : hub.id === 'seedance-2-5'
            ? SEEDANCE_CARD_POSTER
            : hub.poster,
      }));
  const modelsSectionLabel = exploreConfig?.featuredModels?.sectionLabel || t('Models');
  const campaignIndex = hubs.findIndex(hub => isSeedance26(hub.id));
  const modelRail = useSeedanceImpression('rail', active && campaignIndex >= 0, campaignIndex + 1);
  const [allowPreviewPlayback, setAllowPreviewPlayback] = useState(false);
  const [hoveredHubIndex, setHoveredHubIndex] = useState<number | null>(null);
  useEffect(() => {
    if (typeof IntersectionObserver !== 'function' || typeof window.matchMedia !== 'function') return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let settled = false;
    let idleId: number | undefined;
    let timerId: number | undefined;
    const update = () => setAllowPreviewPlayback(settled && !document.hidden && !motion.matches);
    const arm = () => {
      settled = true;
      update();
    };
    // Defer the ~2.5 MB ambient model-card preview videos until after window load + idle so
    // crisp WebP posters paint immediately and MP4 streams never contend with above-the-fold LCP.
    const scheduleArm = () => {
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(arm, { timeout: 2500 });
      } else {
        timerId = window.setTimeout(arm, 1200);
      }
    };
    const onLoad = () => scheduleArm();
    if (document.readyState === 'complete') {
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(arm, { timeout: 2500 });
      } else {
        arm();
      }
    } else {
      window.addEventListener('load', onLoad, { once: true });
    }
    document.addEventListener('visibilitychange', update);
    motion.addEventListener('change', update);
    return () => {
      window.removeEventListener('load', onLoad);
      if (idleId !== undefined && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleId);
      if (timerId !== undefined) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', update);
      motion.removeEventListener('change', update);
    };
  }, []);
  const track = (extra: Record<string, string | number>) =>
    send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'open_studio', ...extra });

  const activePreviewIndices = new Set<number>();
  const isVideoHub = (hub: ResolvedModelHubCard) =>
    hub.id === 'nano-banana-3' || hub.id === 'happywan' || hub.id === 'seedance-2-5' || hub.id === 'seedance-2-6' || Boolean(hub.previewVideoUrl);
  if (hoveredHubIndex !== null && hoveredHubIndex >= 0 && hoveredHubIndex < hubs.length && isVideoHub(hubs[hoveredHubIndex])) {
    activePreviewIndices.add(hoveredHubIndex);
  }
  for (let i = 0; i < hubs.length; i++) {
    if (activePreviewIndices.size >= 2) break;
    if (isVideoHub(hubs[i])) activePreviewIndices.add(i);
  }

  return (
    <div className="om-home-landing">
      {!modelsFirst && showAgent && <div className="om-home-row om-home-row-hero">
        <AgentCard active={active} cloudMode={cloudMode} homeBriefRef={homeBriefRef} onSubmit={handoff => {
          // nav_target must be a hyphenated slug: an event with an invalid field is dropped whole.
          trackV2ElementClicked(
            {
              page: 'explore',
              area: 'composer',
              element: 'try_prompt',
              option_value: sanitizeSnakeEnum(handoff.mode ?? 'agent'),
              nav_target: 'home',
            },
            { studio: 'super_agent' },
          );
          track({ ...slugField('studio_id', handoff.mode ?? 'agent'), nav_target: 'super-agent' } as Record<string, string>);
          queueSuperAgentHandoff(handoff);
          onOpenAgent();
        }} />
      </div>}
      {hubs.length > 0 && (
        <section ref={modelRail} className="om-home-row-studios-section" aria-label={modelsSectionLabel}>
          <HorizontalRail label={modelsSectionLabel} className="om-home-row-studios-rail" viewportClassName="om-home-row om-home-row-studios">
            {hubs.map((hub, index) => (
              <ModelHubCard
                key={`${hub.id}-${index}`}
                hub={hub}
                active={active && allowPreviewPlayback && activePreviewIndices.has(index)}
                onHoverChange={hovered => setHoveredHubIndex(prev => (hovered ? index : (prev === index ? null : prev)))}
                onOpen={() => {
                  trackV2ElementClicked({
                    page: 'explore',
                    area: 'home_model_rail',
                    element: 'open',
                    position: index + 1,
                    option_value: sanitizeSnakeEnum(hub.id),
                    nav_target: isSeedance26(hub.id) ? 'studio' : 'explore',
                  });
                  track({ ...slugField('hub_id', hub.id), nav_target: 'model-hub', ...(isSeedance26(hub.id) ? { position: index + 1 } : {}) });
                  onOpenModelHub(hub.id);
                }}
              />
            ))}
          </HorizontalRail>
        </section>
      )}
      {afterModelsSlot}
      <SectionErrorBoundary section="home-model-grid"><HomeModelGrid active={active} showCampaign={showCampaignHero} exploreConfig={exploreConfig} onExpireCampaign={onExpireCampaign} onMarkCheckoutReturn={onMarkGridCheckoutReturn} onNavigate={onOpenModel} /></SectionErrorBoundary>
    </div>
  );
}
