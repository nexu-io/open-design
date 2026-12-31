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
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import { homeBriefHandoff, queueSuperAgentHandoff } from './superAgentHandoff';
import { clearAuthPendingDraft, isHomeBriefDraftAction, matchesAuthReturnPath, readAuthPendingDraft } from './authRecoveryStore';
import { readInitialPendingBrief, usePendingBriefAutoResume } from './usePendingBriefAutoResume';
import { useOptionalWorkspaceChrome } from './WorkspaceChromeContext';
import { useUnsentContent } from './unsentContent';
import { useRotatingIndex } from './HomePromptBox';
import { FeaturedModelRail } from './FeaturedModelRail';
import type { ExplorePageContent } from './explorePageClient';
import { HomeModelGrid } from './HomeModelGrid';
import type { StudioDestination } from './creativeStudios';
import { HOME_PLACEHOLDER_MODES, HOME_PLACEHOLDER_PROMPTS } from '../../../shared/home-placeholder-prompts';
import './homeLanding.css';
import { RiArrowRightLine } from 'open-design-ui/icons';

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
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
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
  const gamesEnabled = useCloudFeatureEnabled('gameStudio');
  const cloudMode = useCloudDisklessMode();
  const hostedGame = cloudMode && currentProductId() === 'opengame';
  const showAgent = !hostedGame || gamesEnabled;
  const track = (extra: Record<string, string | number>) =>
    send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'open_studio', ...extra });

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
      {!cloudMode && <FeaturedModelRail active={active} exploreConfig={exploreConfig} onOpenModelHub={onOpenModelHub} />}
      {afterModelsSlot}
      <SectionErrorBoundary section="home-model-grid"><HomeModelGrid active={active} showCampaign={showCampaignHero} exploreConfig={exploreConfig} onExpireCampaign={onExpireCampaign} onMarkCheckoutReturn={onMarkGridCheckoutReturn} onNavigate={onOpenModel} /></SectionErrorBoundary>
    </div>
  );
}
