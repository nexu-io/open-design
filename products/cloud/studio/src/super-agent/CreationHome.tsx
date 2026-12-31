import { MediaThreadSkeleton } from './MediaThreadSkeleton';
import { Activity, lazy, Suspense, useEffect, useState, type ComponentProps, type ReactNode, type RefObject } from 'react';
import { PreviewCard } from '@base-ui/react/preview-card';
import { Button } from 'open-design-ui/button';
import { POPUP_LAYER } from '../components/ui/floatingSurface';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { HorizontalRail } from '../motion/HorizontalRail';
import { trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import productSetArt from '../motion/scene-art/splash-float-product.webp';
import dramaArt from '../motion/scene-art/image-curated-trench.webp';
import watchArt from '../scenario/ad-templates/trend-glass-smartwatch.webp';
import reskinArt from '../scenario/ad-templates/game-hero-pop-odyssey.webp';
import productVideo from './art/bo-h100.mp4?no-inline';
import productPoster from './art/bo-h100.jpg';
import dramaPoster from './art/changan.jpg';
import detailPoster from './art/example-detail.webp';
import motionArt from './art/home-motion.webp';
import prototypeArt from './art/home-prototype.webp';
import remakeArt from './art/home-recreate.webp';
import { ensureActiveLocaleNamespaces } from '../i18n/messages';
import { preloadableLazyWithChunkReload } from '../utils/chunkReload';
import type { CreationType } from './CreationTypeMenu';
import { useGuestAction } from '../motion/useStudioDraftBoundary';
import { hasPendingGuestStudioAutoSubmit, readPersistedStudioDrafts } from '../motion/authRecoveryStore';
import remakeVideo from './art/home-seedance-2-6.mp4?no-inline';
import type { ShortcutSend } from './ShortcutComposer';
import './creationHome.css';


// Only the creation home uses asset studios. The standalone Game host supplies its own home.
const HomeMediaComposer = preloadableLazyWithChunkReload(async () => {
  const [module] = await Promise.all([import('./HomeMediaComposer'), ensureActiveLocaleNamespaces(['assets'])]);
  return module;
});

const ShortcutComposer = lazy(() => import('./ShortcutComposer'));

const SHOW_SHORTCUT_PREVIEWS = false;

const tasks = [
  {
    id: 'video_reproduction', cover: remakeArt,
    title: 'Video remake', compact: 'Match shots and pace', detail: 'Match the original shots and pacing',
    preview: { title: 'Creative video remake', src: remakeVideo, poster: remakeArt,
      description: 'Upload a video or paste a link to recreate its shots, camera moves and pacing. You can replace people, products or scenes.' },
    panel: 'remake',
  },
  {
    id: 'product_kit', cover: productSetArt,
    title: 'Product kit', compact: 'One photo, a full kit', detail: 'Build a kit from one product shot',
    preview: { title: 'Product kit', src: productVideo, poster: productPoster,
      description: 'Upload one product photo to create matching hero shots, feature highlights, detail views, lifestyle images and size guides.' },
    panel: 'kit',
  },
  {
    id: 'drama_adaptation', cover: dramaArt,
    title: 'Adapt a story', compact: 'Novel to episodes', detail: 'Turn a novel into a series',
    prompt: 'Adapt my story into a vertical drama. Outline the characters and episodes, then write the scenes, dialogue and shots for episode one. Open with conflict and end on a cliffhanger.',
  },
  {
    id: 'product_film', cover: watchArt,
    title: 'Product film', compact: 'Show key features', detail: 'Show selling points in a short film',
    prompt: 'Make a 30-second film from my product assets. Start with a customer problem, show how the product solves it, then close with the brand and a call to action. Start with a storyboard and narration.',
  },
  {
    id: 'game_reskin', cover: reskinArt,
    title: 'Game reskin', compact: 'New look, same play', detail: 'Redesign the art and keep the gameplay',
    prompt: 'Keep the gameplay, levels and controls of my game. Redesign the characters, environments, props and UI. Use my reference images to propose an art direction and list the assets to replace.',
  },
  {
    id: 'prototype', cover: prototypeArt,
    title: 'Interactive Prototype', compact: 'Clickable prototype', detail: 'Design a clickable prototype',
    prompt: 'Design a clickable app prototype. Confirm the audience and core task, then connect the home, detail and completion screens with working interactions.',
  },
  {
    id: 'product_page', cover: detailPoster,
    title: 'Product page', compact: 'Tell a visual story', detail: 'Explain features with images and text',
    prompt: 'Design a mobile product page. Lead with a hero image and one key benefit, then show use cases, close-ups and a spec comparison. Keep a buy button fixed at the bottom.',
  },
  {
    id: 'brand_motion', cover: motionArt,
    title: 'Logo motion', compact: 'Animate a logo', detail: 'Create an animated brand intro',
    prompt: 'Create a 5-second intro using my brand logo. Trace the outline, fill it with the brand colors, then hold on the brand name.',
  },
  {
    id: 'drama_remake', cover: dramaPoster,
    title: 'Drama remake', compact: 'Match story beats', detail: 'Break down conflicts and twists',
    prompt: 'Recreate the pacing of a short drama. Analyze the opening, conflict and twist of my reference, or start with mistaken identity at a lantern festival in Chang’an. Write an original 60-second vertical episode with shots, dialogue and a cliffhanger.',
  },
] as const;

type Task = typeof tasks[number];
type Panel = Extract<Task, { panel: string }>['panel'];

function TaskPreview({ preview, onUpload }: {
  preview: Extract<Task, { preview: unknown }>['preview'];
  onUpload?: () => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="om-remake-preview">
      <video autoPlay muted loop playsInline poster={preview.poster} src={preview.src} />
      <div className="om-remake-info">
        <strong>{t(preview.title)}</strong>
        <p data-expanded={onUpload ? undefined : expanded}>{t(preview.description)}</p>
        {onUpload ? (
          <Button type="button" className="om-product-upload" onClick={onUpload}>{t('Upload product image')}</Button>
        ) : (
          <Button variant="plain" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? t('Collapse') : t('About this shortcut')}<RemixIcon name={expanded ? 'arrow-up-s-line' : 'arrow-right-s-line'} size={15} />
          </Button>
        )}
      </div>
    </div>
  );
}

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

function CreationLanding({ active, composer, media, examples, templates, onShortcutSend, onHomePrompt }: {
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
  examples?: ReactNode;
  templates: ReactNode;
  onHomePrompt: (prompt: string) => void;
  onShortcutSend: ShortcutSend;
}) {
  const { t } = useI18n();
  const [panel, setPanel] = useState<Panel>();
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
  useEffect(() => {
    if (!active) return;
    trackV2ElementViewed(
      { page: 'home', area: 'hero', element: 'start_entry' },
      { viewKey: 'creation_home_starters', studio: 'super_agent' },
    );
  }, [active]);

  function openTask(task: Task, position: number) {
    trackV2ElementClicked({
      page: 'home', area: 'hero', element: 'start_entry', option_value: task.id, position,
    }, { studio: 'super_agent' });
    if ('panel' in task) {
      setPanel(task.panel);
    } else {
      setPanel(undefined);
      onHomePrompt(t(task.prompt));
    }
  }

  const cards = tasks.map((task, index) => {
    const open = () => openTask(task, index + 1);
    const card = (
      <Button key={task.id} variant="plain" type="button" data-task={task.id} onClick={open}>
        <span className="om-home-task-copy">
          <strong>{t(task.title)}</strong>
          <small>{t(task.detail)}</small>
          <small className="om-home-task-compact">{t(task.compact)}</small>
        </span>
        <span className="om-home-task-cover">
          <img src={task.cover} alt="" draggable={false} decoding="async" />
        </span>
      </Button>
    );
    if (!('preview' in task) || !SHOW_SHORTCUT_PREVIEWS || !active || panel === task.panel) return card;
    return (
      <PreviewCard.Root key={task.id}>
        <PreviewCard.Trigger render={card} delay={150} closeDelay={100} />
        <PreviewCard.Portal>
          <PreviewCard.Positioner side="bottom" sideOffset={4} collisionPadding={8} className={POPUP_LAYER}>
            <PreviewCard.Popup aria-label={t(task.preview.title)}>
              <TaskPreview preview={task.preview} onUpload={task.panel === 'kit' ? open : undefined} />
            </PreviewCard.Popup>
          </PreviewCard.Positioner>
        </PreviewCard.Portal>
      </PreviewCard.Root>
    );
  });
  return (
    <div className="om-sa-home">
      <h1 className="om-sa-home-hero">{t('What would you like to create today?')}</h1>
      {panel && <Suspense fallback={null}>
        <ShortcutComposer key={panel} panel={panel} onClose={() => setPanel(undefined)} onSend={onShortcutSend} />
      </Suspense>}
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
      <div className="om-home-task-row" data-composer-source>
        <HorizontalRail label="Quick creation" viewportClassName="om-home-tasks">{cards}</HorizontalRail>
      </div>
      {templates}
    </div>
  );
}
