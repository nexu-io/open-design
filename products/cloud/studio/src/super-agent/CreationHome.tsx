import type { MotionRemix } from './StudioShowcase';
import { MediaThreadSkeleton } from './MediaThreadSkeleton';
import { Activity, lazy, Suspense, useEffect, useState, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { Button } from 'open-design-ui/button';
import type { SuperAgentDesignModuleId } from '../../../shared/super-agent';
import { prioritizeVisibleCovers } from './prioritizeVisibleCovers';
import { useI18n } from '../i18n/I18n';
import type { ModeComposerOptions } from './ModeComposerControls';
import type { SuperAgentCreationModeId } from './ModeResourceShowcase';
import { trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract';
import designArt from './art/home-design.webp';
import prototypeArt from './art/home-prototype.webp';
import happyWanArt from './art/home-happywan.webp';
import motionArt from './art/home-motion.webp';
import { SeedanceCover } from '../motion/FeaturedModelPreview';
import seedanceWordmark from '../motion/model-hubs/seedance-2-6/wordmark.svg';
import seedanceArt from './art/home-seedance-2-6.webp';
import seedanceVideo from './art/home-seedance-2-6.mp4?no-inline';
import remakeArt from './art/home-recreate.webp';
import { ensureActiveLocaleNamespaces } from '../i18n/messages';
import { preloadableLazyWithChunkReload } from '../utils/chunkReload';
import type { CreationType } from './CreationTypeMenu';
import { useGuestAction } from '../motion/useStudioDraftBoundary';
import { hasPendingGuestStudioAutoSubmit, readPersistedStudioDrafts } from '../motion/authRecoveryStore';
import './creationHome.css';
import { RiArrowRightUpLine } from 'open-design-ui/icons';

const HomeShowcase = lazy(() => import('./HomeShowcase'));

// Only the creation home uses asset studios. The standalone Game host supplies its own home.
const HomeMediaComposer = preloadableLazyWithChunkReload(async () => {
  const [module] = await Promise.all([import('./HomeMediaComposer'), ensureActiveLocaleNamespaces(['assets'])]);
  return module;
});

type Starter = {
  key: string;
  id: SuperAgentCreationModeId;
  title: string;
  designModule?: SuperAgentDesignModuleId;
  optionsPatch?: Partial<ModeComposerOptions>;
  homePrompt?: string;
  hub?: string;
};

const GAME_STARTER: Starter = { key: 'game', id: 'game', title: 'Build a game' };

const FEATURED_STARTERS: (Starter & { art: string; description: string })[] = [
  {
    key: 'video_reproduction', id: 'motion', art: remakeArt, title: 'Video reproduction', description: 'Match the reference pacing',
    homePrompt: 'Recreate the pacing and transitions of my reference video as an editable Motion project.',
  },
  { key: 'design', id: 'design', art: designArt, title: 'Design Studio', description: 'Websites and posters' },
  {
    key: 'happywan', id: 'motion', art: happyWanArt, title: 'HappyWan', description: 'Text or image to video',
    hub: 'happywan', optionsPatch: { motionEngine: 'video-model' },
  },
  { key: 'motion', id: 'motion', art: motionArt, title: 'Motion Studio', description: 'Create editable videos' },
  {
    key: 'seedance_2_6', id: 'motion', art: seedanceArt, title: 'Seedance 2.6', description: 'Text or image to video',
    hub: 'seedance-2-6', optionsPatch: { motionEngine: 'video-model' },
  },
  { key: 'prototype', id: 'design', designModule: 'prototype', art: prototypeArt, title: 'Interactive Prototype', description: 'Create clickable prototypes' },
];

const MediaConversation = preloadableLazyWithChunkReload(async () => {
  const [module] = await Promise.all([import('./MediaConversation'), ensureActiveLocaleNamespaces(['assets'])]);
  return module;
});

export function CreationHome(props: ComponentProps<typeof CreationLanding> | { conversation: ComponentProps<typeof MediaConversation> }) {
  if ('conversation' in props) {
    return <Suspense fallback={<MediaThreadSkeleton />}><MediaConversation key={props.conversation.thread.id} {...props.conversation} /></Suspense>;
  }
  return <CreationLanding {...props} />;
}

function CreationLanding({ active, composer, media, examples, templates, onModeIntent, onHomePrompt, onEnterMode, onOpenModelHub, onOpenGame, onMotionRemix }: {
  active: boolean;
  composer: ReactNode;
  media?: {
    visited: Exclude<CreationType, 'agent'>[];
    owner?: string;
    type: CreationType;
    scrollRef: RefObject<HTMLDivElement | null>;
    guest: boolean;
    onJobs?: ComponentProps<typeof HomeMediaComposer>['onJobs'];
    onChange: (type: CreationType) => void;
  };
  examples: ReactNode;
  templates: ReactNode;
  onModeIntent?: () => void;
  onHomePrompt: (prompt: string) => void;
  onOpenGame?: (id?: string) => void;
  onMotionRemix?: MotionRemix;
  onOpenModelHub?: (id: string) => void;
  onEnterMode: (mode: SuperAgentCreationModeId, designModule?: SuperAgentDesignModuleId, patch?: Partial<ModeComposerOptions>) => void;
}) {
  const { t } = useI18n();
  const [previewReady, setPreviewReady] = useState(false);
  useEffect(() => {
    if (!active || previewReady) return;
    let frame = 0;
    let cancel = () => {};
    const enable = () => setPreviewReady(true);
    const schedule = () => {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (typeof window.requestIdleCallback === 'function') {
            const id = window.requestIdleCallback(enable, { timeout: 1500 });
            cancel = () => window.cancelIdleCallback(id);
          } else {
            const id = window.setTimeout(enable, 100);
            cancel = () => window.clearTimeout(id);
          }
        });
      });
    };
    if (document.readyState === 'complete') schedule();
    else window.addEventListener('load', schedule, { once: true });
    return () => {
      window.removeEventListener('load', schedule);
      cancelAnimationFrame(frame);
      cancel();
    };
  }, [active, previewReady]);
  const approved = useGuestAction();
  // A full-page login starts with an empty visit list. Reopen the approved tool
  // and leave the one-shot claim and model checks to the existing studio form.
  useEffect(() => {
    if (!active || !media || media.guest || media.visited.length || !approved) return;
    const kind = (['image', 'video', 'music'] as const).find(type => approved.startsWith(`home-${type}/`));
    if (kind && hasPendingGuestStudioAutoSubmit(approved) && readPersistedStudioDrafts()[approved]) {
      media.onChange(kind);
    }
  }, [active, approved, media]);
  const [gameTitleStart, gameTitleAccent, gameTitleEnd] = t('One sentence.\n{highlightStart}One mini-game.{highlightEnd}')
    .split(/\{highlightStart\}|\{highlightEnd\}/);
  useEffect(() => {
    if (!active) return;
    trackV2ElementViewed(
      { page: 'home', area: 'hero', element: 'start_entry' },
      { viewKey: 'creation_home_starters', studio: 'super_agent' },
    );
  }, [active]);
  const openStarter = (card: Starter, position: number) => {
    const mode = card.id;
    trackV2ElementClicked({
      page: 'home',
      area: 'hero',
      element: 'start_entry',
      option_value: sanitizeSnakeEnum(card.key) ?? 'other',
      position,
    }, { studio: mode === 'game' ? 'game' : mode === 'motion' ? 'motion' : mode === 'design' ? 'design' : 'super_agent' });
    if (card.homePrompt) {
      onHomePrompt(t(card.homePrompt));
      return;
    }
    if (card.hub && onOpenModelHub) {
      onOpenModelHub(card.hub);
      return;
    }
    onEnterMode(mode, card.designModule, card.optionsPatch);
  };
  return (
    <div className="om-sa-home">
      <h1 className="om-sa-home-hero">{t('What would you like to create today?')}</h1>
      <Suspense fallback={composer}>
        {(!media || media.type === 'agent') && composer}
        {media?.visited.map(kind => (
          <Activity key={`${media.owner}:${kind}`} mode={media.type === kind ? 'visible' : 'hidden'}>
            <HomeMediaComposer kind={kind} scrollRef={media.scrollRef} active={active && media.type === kind}
              guest={media.guest} onJobs={media.onJobs} returnKey={approved} onChange={media.onChange} />
          </Activity>
        ))}
      </Suspense>
      {examples}
      <div ref={prioritizeVisibleCovers} className="om-sa-starter-grid">
        <Button type="button" variant="plain" className="om-sa-starter-card om-sa-game-feature" aria-label={t(GAME_STARTER.title)} onPointerEnter={onModeIntent} onClick={() => openStarter(GAME_STARTER, 1)}>
          <span className="om-sa-starter-surface">
            <span className="om-sa-game-copy">
              <strong>{gameTitleStart}<span className="om-sa-game-title-accent">{gameTitleAccent}</span>{gameTitleEnd}</strong>
              <span className="om-sa-game-cta">{t(GAME_STARTER.title)} <RiArrowRightUpLine size={14} /></span>
            </span>
          </span>
        </Button>
        {FEATURED_STARTERS.map((card, index) => (
          <Button
            key={card.key}
            type="button"
            variant="plain"
            className="om-sa-starter-card"
            aria-label={card.hub === 'seedance-2-6' ? card.title : undefined}
            data-starter={card.key}
            data-hub={card.hub}
            onPointerEnter={card.hub || card.homePrompt ? undefined : onModeIntent}
            onClick={() => openStarter(card, index + 2)}
          >
            {card.hub === 'seedance-2-6' ? (
              <span className="om-sa-seedance-cover om-home-model-seedance">
                <SeedanceCover compactBrand={false} eager active={active && previewReady} poster={card.art} src={seedanceVideo} wordmark={seedanceWordmark} />
              </span>
            ) : (
              <span className="om-sa-starter-surface">
                <img className="om-sa-tile-art" src={card.art} alt="" width={86} height={66} loading="eager" decoding="async" draggable={false} />
                <span className="om-sa-tile-copy">
                  <strong>{card.hub ? card.title : t(card.title)}</strong>
                  <small>{t(card.description)}</small>
                </span>
                <RiArrowRightUpLine className="om-sa-tile-arrow" size={18} />
              </span>
            )}
          </Button>
        ))}
      </div>
      <Suspense fallback={null}>
        <HomeShowcase active={active} onOpenModelHub={onOpenModelHub} onOpenGame={onOpenGame}
          onMotionRemix={onMotionRemix} onPrototype={onHomePrompt} />
      </Suspense>
      {templates}
    </div>
  );
}
